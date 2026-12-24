import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import sharp from 'sharp';
import cfg from './config.js';
import { insert } from './db.js';
import { rid, UserError } from './util.js';

const exec = promisify(execFile);
export const mediaPath = f => path.join(cfg.dataDir, 'media', path.basename(f));
export const mediaUrl = f => `${cfg.appUrl}/m/${f}`;
sharp.concurrency(2);

/** 统一成三个平台都接受的 JPEG：最大 1080×1350，比例限制在 4:5 到 1.91:1，超出补白边 */
export async function addImage(shopId, productId, buf) {
  let out;
  try {
    const { data, info } = await sharp(buf, { limitInputPixels: 6e7 }).rotate().flatten({ background: '#fff' }).toColourspace('srgb').resize(1080, 1350, { fit: 'inside', withoutEnlargement: true }).toBuffer({ resolveWithObject: true });
    if (Math.max(info.width, info.height) < 320) throw new UserError('图片太小了，请用边长 600 像素以上的图');
    const r = info.width / info.height;
    const w = r < 0.8 ? Math.ceil(info.height * 0.8) : info.width, h = r > 1.9 ? Math.ceil(info.width / 1.9) : info.height;
    const box = { width: Math.max(w, 1), height: Math.max(h, 1) };
    out = await sharp(data).resize({ ...box, fit: 'contain', background: '#fff' }).jpeg({ quality: 88 }).toBuffer({ resolveWithObject: true });
  } catch (e) { if (e instanceof UserError) throw e; throw new UserError('有一张图片打不开，请换成 JPG 或 PNG'); }
  const name = rid(18), file = name + '.jpg', thumb = name + '-s.jpg';
  await fs.promises.writeFile(mediaPath(file), out.data);
  await sharp(out.data).resize(640, 640, { fit: 'inside' }).jpeg({ quality: 78 }).toFile(mediaPath(thumb));
  return insert('media', { shop_id: shopId, product_id: productId, kind: 'image', file, thumb, width: out.info.width, height: out.info.height, created: Date.now() });
}

/** 视频转成 H.264 + AAC。强制按 mov/mp4 解析，避免恶意播放列表读取服务器文件 */
export async function addVideo(shopId, productId, src) {
  const inp = ['-protocol_whitelist', 'file', '-f', 'mov'];
  let p;
  try { p = JSON.parse((await exec('ffprobe', ['-v', 'error', ...inp, '-show_streams', '-show_format', '-of', 'json', src], { timeout: 30000 })).stdout); } catch { throw new UserError('视频打不开，请用手机直接拍的 MP4 或 MOV'); }
  const v = p.streams.find(s => s.codec_type === 'video'), a = p.streams.some(s => s.codec_type === 'audio'), dur = Number(p.format.duration);
  if (!v || !(dur >= 3 && dur <= 90)) throw new UserError('视频长度需要在 3 到 90 秒之间');
  const name = rid(18), file = name + '.mp4', thumb = name + '-s.jpg';
  try {
    await exec('ffmpeg', ['-v', 'error', '-y', ...inp, '-i', src, ...(a ? [] : ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-shortest']), '-map', '0:v:0', '-map', a ? '0:a:0' : '1:a:0',
      '-vf', "scale='if(gt(iw,ih),-2,min(1080,iw))':'if(gt(iw,ih),min(1080,ih),-2)',fps=30,setsar=1,pad=ceil(iw/2)*2:ceil(ih/2)*2", '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ar', '48000', '-b:a', '128k', '-map_metadata', '-1', '-movflags', '+faststart', '-threads', '2', mediaPath(file)], { timeout: 10 * 6e4 });
    await exec('ffmpeg', ['-v', 'error', '-y', '-ss', '1', '-i', mediaPath(file), '-frames:v', '1', '-vf', 'scale=640:-2', mediaPath(thumb)], { timeout: 30000 });
  } catch { fs.rmSync(mediaPath(file), { force: true }); throw new UserError('视频处理失败，请换一个文件再试'); }
  const o = JSON.parse((await exec('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'json', mediaPath(file)])).stdout).streams[0];
  return insert('media', { shop_id: shopId, product_id: productId, kind: 'video', file, thumb, width: o.width, height: o.height, duration: dur, created: Date.now() });
}
export const dropFiles = rows => rows.forEach(m => [m.file, m.thumb].forEach(f => fs.rmSync(mediaPath(f), { force: true })));
