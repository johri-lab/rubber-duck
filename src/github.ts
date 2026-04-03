import { Octokit } from '@octokit/rest';

export class GitHubService {
  private octokit: Octokit;
  private defaultOwner: string;
  private defaultRepo: string;

  constructor() {
    const token = process.env.GITHUB_TOKEN;
    if (!token) {
      throw new Error('GITHUB_TOKEN environment variable is required');
    }

    this.octokit = new Octokit({ auth: token });
    this.defaultOwner = process.env.GITHUB_OWNER || '';
    this.defaultRepo = process.env.GITHUB_REPO || '';
  }

  /**
   * Parse "owner/repo" string, falling back to defaults.
   */
  private parseRepo(repo?: string): { owner: string; repo: string } {
    if (repo && repo.includes('/')) {
      const [owner, repoName] = repo.split('/');
      return { owner, repo: repoName };
    }

    const owner = this.defaultOwner;
    const repoName = repo || this.defaultRepo;

    if (!owner || !repoName) {
      throw new Error(
        'Repository must be specified as "owner/repo" or set GITHUB_OWNER and GITHUB_REPO environment variables',
      );
    }

    return { owner, repo: repoName };
  }

  /**
   * Search code in a repository using GitHub code search API.
   */
  async searchCode(
    query: string,
    repo?: string,
  ): Promise<{
    results: { path: string; repository: string; text_matches: string[] }[];
  }> {
    try {
      const { owner, repo: repoName } = this.parseRepo(repo);
      const qualifiedQuery = `${query} repo:${owner}/${repoName}`;

      const response = await this.octokit.rest.search.code({
        q: qualifiedQuery,
        headers: {
          accept: 'application/vnd.github.text-match+json',
        },
      });

      const results = response.data.items.map((item) => ({
        path: item.path,
        repository: item.repository.full_name,
        text_matches: (item.text_matches || []).map(
          (match) => match.fragment || '',
        ),
      }));

      return { results };
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unknown error during code search';
      throw new Error(`GitHub code search failed: ${message}`);
    }
  }

  /**
   * Read a file's content from a repo (returns decoded UTF-8 string).
   */
  async readFile(
    path: string,
    repo?: string,
    ref?: string,
  ): Promise<{ content: string; sha: string }> {
    try {
      const { owner, repo: repoName } = this.parseRepo(repo);

      const response = await this.octokit.rest.repos.getContent({
        owner,
        repo: repoName,
        path,
        ...(ref ? { ref } : {}),
      });

      const data = response.data;

      if (Array.isArray(data)) {
        throw new Error(`Path "${path}" is a directory, not a file. Use listDirectory instead.`);
      }

      if (data.type !== 'file' || !('content' in data)) {
        throw new Error(`Path "${path}" is not a file or has no content.`);
      }

      const content = Buffer.from(data.content, 'base64').toString('utf-8');
      return { content, sha: data.sha };
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('Path "')) {
        throw error;
      }
      const message =
        error instanceof Error ? error.message : 'Unknown error reading file';
      throw new Error(`GitHub readFile failed for "${path}": ${message}`);
    }
  }

  /**
   * List directory contents.
   */
  async listDirectory(
    path: string,
    repo?: string,
    ref?: string,
  ): Promise<{
    entries: { name: string; type: string; path: string }[];
  }> {
    try {
      const { owner, repo: repoName } = this.parseRepo(repo);

      const response = await this.octokit.rest.repos.getContent({
        owner,
        repo: repoName,
        path,
        ...(ref ? { ref } : {}),
      });

      const data = response.data;

      if (!Array.isArray(data)) {
        throw new Error(`Path "${path}" is a file, not a directory. Use readFile instead.`);
      }

      const entries = data.map((item) => ({
        name: item.name,
        type: item.type,
        path: item.path,
      }));

      return { entries };
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('Path "')) {
        throw error;
      }
      const message =
        error instanceof Error ? error.message : 'Unknown error listing directory';
      throw new Error(`GitHub listDirectory failed for "${path}": ${message}`);
    }
  }

  /**
   * Create a branch, commit files to it, and open a PR. Returns the PR URL.
   *
   * Steps:
   * 1. Get the base branch's latest SHA
   * 2. Create a new branch from that SHA
   * 3. For each file: create blobs, build a new tree
   * 4. Create a commit on the new branch
   * 5. Open a PR
   */
  async createPullRequest(params: {
    title: string;
    body: string;
    branchName: string;
    baseBranch?: string;
    files: { path: string; content: string }[];
    repo?: string;
  }): Promise<{ pr_url: string; pr_number: number }> {
    try {
      const { owner, repo: repoName } = this.parseRepo(params.repo);
      const baseBranch = params.baseBranch || 'main';

      // 1. Get the base branch's latest commit SHA
      const baseRef = await this.octokit.rest.git.getRef({
        owner,
        repo: repoName,
        ref: `heads/${baseBranch}`,
      });
      const baseSha = baseRef.data.object.sha;

      // 2. Create a new branch from that SHA
      await this.octokit.rest.git.createRef({
        owner,
        repo: repoName,
        ref: `refs/heads/${params.branchName}`,
        sha: baseSha,
      });

      // 3. Get the base commit's tree SHA
      const baseCommit = await this.octokit.rest.git.getCommit({
        owner,
        repo: repoName,
        commit_sha: baseSha,
      });
      const baseTreeSha = baseCommit.data.tree.sha;

      // 4. Create blobs for each file and build a new tree
      const treeItems = await Promise.all(
        params.files.map(async (file) => {
          const blob = await this.octokit.rest.git.createBlob({
            owner,
            repo: repoName,
            content: Buffer.from(file.content).toString('base64'),
            encoding: 'base64',
          });

          return {
            path: file.path,
            mode: '100644' as const,
            type: 'blob' as const,
            sha: blob.data.sha,
          };
        }),
      );

      const newTree = await this.octokit.rest.git.createTree({
        owner,
        repo: repoName,
        base_tree: baseTreeSha,
        tree: treeItems,
      });

      // 5. Create a commit pointing to the new tree
      const newCommit = await this.octokit.rest.git.createCommit({
        owner,
        repo: repoName,
        message: params.title,
        tree: newTree.data.sha,
        parents: [baseSha],
      });

      // 6. Update the branch ref to point to the new commit
      await this.octokit.rest.git.updateRef({
        owner,
        repo: repoName,
        ref: `heads/${params.branchName}`,
        sha: newCommit.data.sha,
      });

      // 7. Open a pull request
      const pr = await this.octokit.rest.pulls.create({
        owner,
        repo: repoName,
        title: params.title,
        body: params.body,
        head: params.branchName,
        base: baseBranch,
      });

      return {
        pr_url: pr.data.html_url,
        pr_number: pr.data.number,
      };
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unknown error creating pull request';
      throw new Error(`GitHub createPullRequest failed: ${message}`);
    }
  }
}

export const github = new GitHubService();
