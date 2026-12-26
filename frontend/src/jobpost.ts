// The job post pasted for a version, kept in this computer's web storage (not part of backups).
export type Job = { post: string; extra: string; ignored: string[] };

const key = (versionId: string) => `resume.job.${versionId}`;

export function loadJob(versionId: string): Job {
  try {
    const saved = JSON.parse(localStorage.getItem(key(versionId)) ?? "{}");
    return { post: saved.post ?? "", extra: saved.extra ?? "", ignored: saved.ignored ?? [] };
  } catch {
    return { post: "", extra: "", ignored: [] };
  }
}

export function saveJob(versionId: string, { post, extra, ignored }: Job) {
  try {
    if (post || extra || ignored.length) localStorage.setItem(key(versionId), JSON.stringify({ post, extra, ignored }));
    else localStorage.removeItem(key(versionId));
  } catch {
    // storage full or blocked: the post just isn't remembered
  }
}
