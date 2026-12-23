export function isPrivatePreviewHost(location: Pick<Location, 'protocol' | 'hostname'>): boolean {
  return location.protocol === 'https:' && (
    location.hostname === 'senta-a-pua-preview-jonroosevelts-projects.vercel.app' ||
    /^senta-a-[a-z0-9]{9}-jonroosevelts-projects\.vercel\.app$/.test(location.hostname)
  );
}
