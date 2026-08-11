// 模块：普通聊天图片附件
// 作用：在神谕主输入区（#so-footer）注入「附图」按钮 + 预览条，并用 api.unsafe.eval 包裹本体
// buildMessages——普通聊天（及同走该构建器的诊断/世界书/参谋/校正/工坊等内置模式）发送时，
// 把待发图片按酒馆多模态消息格式并进最后一条用户消息。本体文件零改动；补丁幂等防重复。
import { LOG_PREFIX } from './constants.js';
import { getPendingImage, readFileAsDataUrl, renderImageChipInto, setPendingImage, setRefresh, takePendingImage } from './image-attach.js';
import { showToast } from './toast.js';

export function injectMainChatImage(api) {
  exposeBridge();
  injectButton();
  patchBuildMessages(api);
}

// 本体补丁代码经 unsafe.eval 跑在神谕模块作用域，拿不到本模块闭包——经 window 桥接取附件。
function exposeBridge() {
  if (window.__soOutlineImage) return;
  window.__soOutlineImage = {
    get: getPendingImage,
    take: takePendingImage,
  };
}

function injectButton() {
  const footer = document.querySelector('#so-footer');
  if (!footer || document.getElementById('so-main-image-attach-wrap')) return;
  const wrap = document.createElement('div');
  wrap.id = 'so-main-image-attach-wrap';
  wrap.className = 'so-main-image-attach-wrap';
  wrap.innerHTML =
    '<button type="button" class="so-outline-mini-btn" id="so-main-image-attach-btn" title="给本条消息附加一张图片（模型/后端需支持视觉）"><i class="fa-solid fa-image"></i> 附图</button>' +
    '<span id="so-main-image-chip" class="so-outline-image-chip" style="display:none"></span>';
  const sendBtn = footer.querySelector('#so-send');
  if (sendBtn) footer.insertBefore(wrap, sendBtn);
  else footer.appendChild(wrap);

  const btn = wrap.querySelector('#so-main-image-attach-btn');
  if (!btn) return;
  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = 'image/*';
  fileInput.style.display = 'none';
  wrap.appendChild(fileInput);
  btn.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files && fileInput.files[0];
    fileInput.value = '';
    if (!file) return;
    try {
      const dataUrl = await readFileAsDataUrl(file);
      setPendingImage({ dataUrl, name: file.name });
      if (file.size > 10 * 1024 * 1024) {
        showToast('图片较大（约 ' + Math.round(file.size / 1048576) + 'MB），部分后端可能拒收；若模型读不到图片，请换更小的图', 'warning');
      } else {
        showToast('已附加图片：' + file.name, 'success');
      }
    } catch (e) {
      console.warn(LOG_PREFIX + '图片读取失败:', e);
      showToast('图片读取失败', 'error');
    }
  });

  setRefresh(() => renderImageChipInto(document.getElementById('so-main-image-chip')));
  renderImageChipInto(document.getElementById('so-main-image-chip'));
}

// 包裹本体 buildMessages：返回后把最后一条 user 消息的 content 换成 [{type:'text'}, {type:'image_url'}]。
// 仅在真有附件时改写，平时逐字节等价（零行为变化）。
function patchBuildMessages(api) {
  if (!api.unsafe || typeof api.unsafe.eval !== 'function') {
    console.warn(LOG_PREFIX + 'api.unsafe.eval 不可用，普通聊天图片附件无法注入。');
    return;
  }
  try {
    api.unsafe.eval(
      'if (typeof buildMessages === "function" && !buildMessages.__soOutlineImagePatched) {\n' +
      '  const originalBuildMessages = buildMessages;\n' +
      '  buildMessages = function () {\n' +
      '    const msgs = originalBuildMessages();\n' +
      '    const bridge = window.__soOutlineImage;\n' +
      '    const image = (bridge && typeof bridge.take === "function") ? bridge.take() : null;\n' +
      '    if (!image || !image.dataUrl || !Array.isArray(msgs)) return msgs;\n' +
      '    for (let i = msgs.length - 1; i >= 0; i--) {\n' +
      '      const m = msgs[i];\n' +
      '      if (m && m.role === "user") {\n' +
      '        const text = (typeof m.content === "string") ? m.content : "";\n' +
      '        const parts = [];\n' +
      '        if (text && text.trim()) parts.push({ type: "text", text: text });\n' +
      '        parts.push({ type: "image_url", image_url: { url: image.dataUrl } });\n' +
      '        m.content = parts;\n' +
      '        break;\n' +
      '      }\n' +
      '    }\n' +
      '    return msgs;\n' +
      '  };\n' +
      '  buildMessages.__soOutlineImagePatched = true;\n' +
      '}'
    );
    console.log(LOG_PREFIX + '已注入普通聊天图片附件补丁。');
  } catch (e) {
    console.warn(LOG_PREFIX + '注入普通聊天图片附件补丁失败:', e);
  }
}
