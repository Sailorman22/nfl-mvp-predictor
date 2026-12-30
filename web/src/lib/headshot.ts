// nflverse headshot_url values point at NFL's Cloudinary CDN with only
// `f_auto,q_auto`, which serves a ~3400x2450 transparent PNG with the face small
// in the middle. Requesting a face-gravity thumbnail at display size (x2 for
// retina) gives a tightly framed portrait at ~20 KB instead of several MB.

const NFL_CLOUDINARY = /^(https:\/\/static\.www\.nfl\.com\/image\/upload\/)(?:[^/]*,[^/]*\/|[a-z]_[^/]*\/)?(.+)$/i;

export function headshotSrc(url: string | null | undefined, width: number, height = width, zoom = 0.7): string | null {
  const u = url?.trim();
  if (!u) return null;
  const m = NFL_CLOUDINARY.exec(u);
  if (!m) return u;
  const w = Math.round(width * 2);
  const h = Math.round(height * 2);
  return `${m[1]}f_auto,q_auto,c_thumb,g_face,z_${zoom},w_${w},h_${h}/${m[2]}`;
}
