// 模块：图片附件状态
// 作用：持有「下一条消息要附带的图片」（data URL），供大纲设置栏 / 主输入区 UI 与提示词构建共享。
// 状态模块只依赖 DOM 的通用渲染（renderImageChipInto）；UI 各入口经 setRefresh 注册自己的重绘回调。
let pendingImage = null;      // { dataUrl, name } | null
const refreshCbs = new Set();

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

// 通用附件条渲染：把当前待发图片画进指定 chip 容器（大纲栏与主输入区共用）。
export function renderImageChipInto(chip) {
  if (!chip) return;
  const image = pendingImage;
  if (!image || !image.dataUrl) {
    chip.style.display = 'none';
    chip.innerHTML = '';
    return;
  }
  chip.style.display = 'inline-flex';
  const name = String(image.name || '图片').replace(/"/g, '&quot;');
  chip.innerHTML =
    '<img class="so-outline-image-thumb" src="' + image.dataUrl + '" alt="附件预览">' +
    '<span class="so-outline-image-name" title="' + name + '">' + name + '</span>' +
    '<button type="button" class="so-outline-mini-btn so-outline-image-remove" title="移除图片"><i class="fa-solid fa-xmark"></i></button>';
  const removeBtn = chip.querySelector('.so-outline-image-remove');
  if (removeBtn) removeBtn.addEventListener('click', () => setPendingImage(null));
}
