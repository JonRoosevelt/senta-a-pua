export const STAGING_HOST = 'senta-a-pua-preview-jonroosevelts-projects.vercel.app';

export function previewHosts(env: Record<string, string | undefined>): string[] {
  const ref = env.VERCEL_GIT_COMMIT_REF;
  if (env.VERCEL_ENV !== 'preview' || !ref || ref === 'main') return [];
  const hosts = [env.VERCEL_URL, env.VERCEL_BRANCH_URL].filter((host): host is string =>
    !!host && /^senta-a-(?:[a-z0-9]{9}|pua-git-[a-z0-9-]+)-jonroosevelts-projects\.vercel\.app$/.test(host)
    && host !== 'senta-a-pua-git-main-jonroosevelts-projects.vercel.app');
  if (ref === 'staging' && hosts.length) hosts.push(STAGING_HOST);
  return hosts;
}

export function isPrivatePreviewHost(location: Pick<Location, 'protocol' | 'host'>, hosts: string[]): boolean {
  return location.protocol === 'https:' && hosts.includes(location.host);
}
