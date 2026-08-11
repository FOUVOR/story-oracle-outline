// 模块：图片附件状态与发送解析
// 作用：统一持有「待发图片」（data URL），并提供：
//   - 附图入口（⋯ 菜单）与发送逻辑共用的状态；
//   - resolveSendImage：发送时解析本条消息要带的图——优先当前待发附件，否则沿用「被回答的那条
//     用户消息」上次发送的图（编辑输入 / 重试重新生成不丢图）；发送后把图记回该消息（内存
//     WeakMap，不落盘，刷新页面即失效）。
let pendingImage = null;      // { dataUrl, name } | null
let unsafeEval = null;        // 本体 api.unsafe.eval 引用（读 convo 用）
const refreshCbs = new Set();
const entryImages = new WeakMap();   // convo 用户消息对象 → 该消息发送时的图片（仅内存）

export function setUnsafeEval(fn) {
  unsafeEval = typeof fn === 'function' ? fn : null;
}

export function getPendingImage() {
  return pendingImage;
}

export function setRefresh(cb) {
  if (typeof cb === 'function') refreshCbs.add(cb);
  return () => refreshCbs.delete(cb);
}

function notifyRefresh() {
  for (const cb of refreshCbs) {
    try { cb(); } catch (e) { /* UI 回调出错不阻塞状态流转 */ }
  }
}

export function setPendingImage(image) {
  pendingImage = image || null;
  notifyRefresh();
}

export function clearPendingImage() {
  setPendingImage(null);
}

// 发送时取走（一次性附件，与酒馆聊天同一行为）：返回后清空并通知 UI 重绘。
export function takePendingImage() {
  const image = pendingImage;
  pendingImage = null;
  notifyRefresh();
  return image;
}

export function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('图片读取失败'));
    reader.readAsDataURL(file);
  });
}

// 解析本次发送应带的图：待发附件 > 该用户消息上次的图；并负责把图记回消息 + 渲染进气泡。
// 返回 null 表示本条消息不带图（消息体保持原样）。
export function resolveSendImage() {
  let entry = null;
  if (unsafeEval) {
    try {
      entry = unsafeEval('[...convo].reverse().find(e => e && e.role === "user") || null');
    } catch (e) { entry = null; }
  }
  let image = takePendingImage();
  if (!image && entry && entryImages.has(entry)) image = entryImages.get(entry);
  if (image && entry && !entryImages.has(entry)) entryImages.set(entry, image);
  if (image) showImageInBubble(image);
  return image;
}

// 把图片渲染进最新一条用户消息的气泡（幂等：同一气泡已有图则跳过，编辑/重试不会重复插入）。
export function showImageInBubble(image) {
  if (!image || !image.dataUrl) return;
  const panel = document.querySelector('#so-messages');
  if (!panel) return;
  const bubbles = panel.querySelectorAll('.so-msg.so-user');
  const last = bubbles[bubbles.length - 1];
  if (!last) return;
  const content = last.querySelector('.so-content') || last;
  if (content.querySelector('.so-chat-image')) return;
  const img = document.createElement('img');
  img.className = 'so-chat-image';
  img.src = image.dataUrl;
  img.alt = image.name || '附件图片';
  content.appendChild(img);
}
