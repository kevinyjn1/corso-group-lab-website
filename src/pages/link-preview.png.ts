/**
 * The picture for link previews (src/lib/link-preview.ts): the group's mark on Michigan blue.
 *
 * It is drawn from the mark's own shapes when the site is built, so it cannot drift from the
 * logo on the page. The mark is in the middle, at the size it has on its square tile on the
 * group's GitHub: a preview that shows the whole picture shows the mark on a blue band, and one
 * that cuts the picture to a square shows the tile whole.
 */
import type { APIRoute } from 'astro';
import sharp from 'sharp';
import { linkPreview } from '../lib/link-preview';
import { LOGO, LOGO_SHAPES } from '../lib/logo';

/** The side of the mark's tile, in the mark's own units. */
const TILE = 326;

export const GET: APIRoute = async () => {
  const { width, height } = linkPreview;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect width="${width}" height="${height}" fill="${LOGO.blue}"/>
  <g transform="translate(${width / 2} ${height / 2}) scale(${height / TILE})">${LOGO_SHAPES}</g>
</svg>`;
  // No part of it is see-through, so it is saved without a channel for that.
  const png = await sharp(Buffer.from(svg)).removeAlpha().png({ compressionLevel: 9 }).toBuffer();
  return new Response(new Uint8Array(png), { headers: { 'Content-Type': 'image/png' } });
};
