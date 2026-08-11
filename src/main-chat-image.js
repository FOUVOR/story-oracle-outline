// 模块：图片附件入口与普通聊天发送补丁
// 作用：
//  1) 在神谕右上角「⋯」展开菜单里注入「附图」项（普通聊天与所有模式共用的统一入口；
//     若用户开了「工具移到标题栏」，则直接以图标按钮进标题栏，与搬过去的其它项同款）；
//  2) 用 api.unsafe.eval 包裹本体 buildMessages——发送时把待发图片按酒馆多模态消息格式并进
//     最后一条用户消息（普通聊天及诊断/世界书/参谋/校正/工坊等内置模式通吃）；
//  3) 图片解析统一走 window.__soOutlineImage.resolve()（见 image-attach.js）：
//     待发附件优先，编辑/重试同一条消息时沿用上次的图，并渲染进聊天气泡。
// 本体文件零改动；补丁幂等防重复。
import { LOG_PREFIX } from './constants.js';
import { clearPendingImage, getPendingImage, readFileAsDataUrl, resolveSendImage, setPendingImage, setRefresh } from './image-attach.js';
import { showToast } from './toast.js';

export function injectMainChatImage(api) {
  exposeBridge();
  injectToolsImageItem();
  patchBuildMessages(api);
}

// 本体补丁代码经 unsafe.eval 跑在神谕模块作用域，拿不到本模块闭包——经 window 桥接解析图片。
function exposeBridge() {
  if (window.__soOutlineImage) return;
  window.__soOutlineImage = {
    get: getPendingImage,
    resolve: resolveSendImage,
  };
}

function injectToolsImageItem() {
  const menu = document.querySelector('#so-tools-menu');
  const header = document.querySelector('#so-header-btns');
  if ((!menu && !header) || document.getElementById('so-tools-image-item')) return;

  const item = document.createElement('div');
  item.id = 'so-tools-image-item';
  item.title = '给本条消息附加一张图片（模型/后端需支持视觉）';
  item.innerHTML = '<i class="fa-solid fa-image"></i>';

  if (menu) {
    // 默认：进 ⋯ 展开菜单，插到「设置」前面，和普通聊天/设置同组。
    item.className = 'so-iconbtn so-tools-item';
    const label = document.createElement('span');
    label.id = 'so-tools-image-label';
    label.textContent = '附图';
    item.appendChild(label);
    const settingsBtn = menu.querySelector('#so-settings-btn');
    if (settingsBtn) menu.insertBefore(item, settingsBtn);
    else menu.appendChild(item);
  } else {
    // 「工具移到标题栏」已开启：⋯ 菜单不存在，作为图标按钮直接进标题栏。
    item.className = 'so-iconbtn';
    const dividers = header.querySelectorAll('.so-hdr-div');
    const divider = dividers[1] || dividers[0];
    if (divider) header.insertBefore(item, divider);
    else header.appendChild(item);
  }

  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = 'image/*';
  fileInput.style.display = 'none';
  document.body.appendChild(fileInput);

  item.addEventListener('click', () => fileInput.click());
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

  // 菜单项状态：有待发图片时显示缩略图 + ✕（可移除）。
  const renderItem = () => {
    const el = document.getElementById('so-tools-image-item');
    if (!el) return;
    el.querySelectorAll('.so-tools-image-thumb, .so-tools-image-clear').forEach((n) => n.remove());
    const label = document.getElementById('so-tools-image-label');
    const image = getPendingImage();
    if (!image || !image.dataUrl) {
      if (label) label.textContent = '附图';
      return;
    }
    if (label) label.textContent = '附图';
    const thumb = document.createElement('img');
    thumb.className = 'so-tools-image-thumb';
    thumb.src = image.dataUrl;
    thumb.alt = image.name || '附件图片';
    el.appendChild(thumb);
    const clear = document.createElement('span');
    clear.className = 'so-tools-image-clear';
    clear.title = '移除图片';
    clear.textContent = '✕';
    clear.addEventListener('click', (e) => {
      e.stopPropagation();
      clearPendingImage();
    });
    el.appendChild(clear);
  };
  setRefresh(renderItem);
  renderItem();
}

// 包裹本体 buildMessages：返回后把最后一条 user 消息的 content 换成 [{type:'text'}, {type:'image_url'}]。
// 图片经桥接 resolve（含编辑/重试回落）；仅在真有图时改写，平时逐字节等价（零行为变化）。
function patchBuildMessages(api) {
  if (!api.unsafe || typeof api.unsafe.eval !== 'function') {
    console.warn(LOG_PREFIX + 'api.unsafe.eval 不可用，图片发送补丁无法注入。');
    return;
  }
  try {
    api.unsafe.eval(
      'if (typeof buildMessages === "function" && !buildMessages.__soOutlineImagePatched) {\n' +
      '  const originalBuildMessages = buildMessages;\n' +
      '  buildMessages = function () {\n' +
      '    const msgs = originalBuildMessages();\n' +
      '    const bridge = window.__soOutlineImage;\n' +
      '    const image = (bridge && typeof bridge.resolve === "function") ? bridge.resolve() : null;\n' +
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
    console.log(LOG_PREFIX + '已注入图片发送补丁（附图入口在 ⋯ 菜单）。');
  } catch (e) {
    console.warn(LOG_PREFIX + '注入图片发送补丁失败:', e);
  }
}
