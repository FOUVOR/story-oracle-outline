// 模块：大纲模板存储
// 作用：管理大纲模板的 localStorage 持久化、默认模板补齐和当前模板选择。
// 保留旧 key，确保从补丁版迁移过来的用户模板不丢失。
import { DEFAULT_TEMPLATE, LOG_PREFIX, SELECTED_TEMPLATE_KEY, STORAGE_KEY } from './constants.js';

export function getTemplates() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    const templates = stored ? JSON.parse(stored) : [];
    if (!Array.isArray(templates)) return [DEFAULT_TEMPLATE];
    if (!templates.find((t) => t && t.id === 'default')) templates.unshift(DEFAULT_TEMPLATE);
    return templates;
  } catch (e) {
    console.error(LOG_PREFIX + '模板加载失败:', e);
    return [DEFAULT_TEMPLATE];
  }
}

export function saveTemplates(templates) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(templates));
    return true;
  } catch (e) {
    console.error(LOG_PREFIX + '模板保存失败:', e);
    return false;
  }
}

export function addTemplate(name, content) {
  const templates = getTemplates();
  const newTemplate = {
    id: nextTemplateId(),
    name: name || '新模板',
    content: content || '',
  };
  templates.push(newTemplate);
  saveTemplates(templates);
  return newTemplate;
}

// 模板 ID 生成：同毫秒内多次新建（如批量导入）也能保证唯一。
let lastTemplateIdTs = 0;
function nextTemplateId() {
  const now = Date.now();
  lastTemplateIdTs = now > lastTemplateIdTs ? now : lastTemplateIdTs + 1;
  return 'template_' + lastTemplateIdTs;
}

/**
 * 从文件名推导模板显示名：去扩展名、_/- 转空格。
 * 例：xianxia_plot.txt -> "xianxia plot"
 */
export function deriveTemplateName(filename) {
  const base = String(filename || '')
    .replace(/\.[^.]+$/, '') // 去掉最后一个扩展名
    .replace(/[_-]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
  return base || '导入模板';
}

/**
 * 校验模板文本：非空，且包含成对的闭合标签（如 <plot_outline>...</plot_outline>）。
 * 与 tags.js 的 extractTagNameFromTemplate 保持同一套标签识别规则。
 */
export function validateTemplateContent(content) {
  const text = String(content || '').trim();
  if (!text) return { ok: false, reason: 'empty' };
  if (!/<([a-z_][a-z0-9_-]*)[^>]*>[\s\S]*?<\/\1>/i.test(text)) return { ok: false, reason: 'no-tags' };
  return { ok: true };
}

/**
 * 导入一个模板。同名模板直接覆盖其内容（名称与 ID 保持不变），否则新建。
 * 返回导入/更新后的模板。
 */
export function importTemplate(name, content) {
  const templates = getTemplates();
  const baseName = String(name || '').trim() || '导入模板';
  const text = String(content || '').trim();
  const existing = templates.find((t) => String(t.name || '').toLowerCase() === baseName.toLowerCase());
  if (existing) {
    existing.content = text;
    saveTemplates(templates);
    return existing;
  }
  return addTemplate(baseName, text);
}

export function updateTemplate(id, updates) {
  const templates = getTemplates();
  const index = templates.findIndex((t) => t.id === id);
  if (index === -1) return false;
  templates[index] = Object.assign({}, templates[index], updates);
  return saveTemplates(templates);
}

export function deleteTemplate(id) {
  if (id === 'default') return false;
  const templates = getTemplates();
  return saveTemplates(templates.filter((t) => t.id !== id));
}

export function getTemplate(id) {
  const templates = getTemplates();
  return templates.find((t) => t.id === id) || templates[0] || DEFAULT_TEMPLATE;
}

export function selectedTemplateId() {
  const select = document.getElementById('so-outline-template-select');
  if (select && select.value) return select.value;
  return localStorage.getItem(SELECTED_TEMPLATE_KEY) || 'default';
}

export function saveSelectedTemplate(id) {
  localStorage.setItem(SELECTED_TEMPLATE_KEY, id);
}
