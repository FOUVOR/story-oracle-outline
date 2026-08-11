// 模块：大纲模式提示词构建
// 作用：实现 registerMode.onSend，用 StoryOracleAPI 的 context 构建角色卡、世界书、
// 最近对话记录，并排除「<角色>-剧情指导」世界书，最终返回 {system, messages}。
import { LOG_PREFIX, OUTLINE_DEFAULT_SYSTEM_PROMPT } from './constants.js';
import { getTemplate, selectedTemplateId } from './templates.js';
import { resolveSendImage } from './image-attach.js';

function getPresetSystemPrompt(api) {
  try {
    const pwin = window.parent || window;
    const helper = pwin.TavernHelper;
    if (!helper || typeof helper.getPreset !== 'function') return null;
    const settings = api.context.getSettings();
    const presetName = settings && settings.sysPromptPresetName;
    if (!presetName) return null;
    const preset = helper.getPreset(presetName);
    if (!preset || !Array.isArray(preset.prompts)) return null;
    let systemPrompt = preset.prompts.find((p) => p.identifier === 'system_prompt');
    if (!systemPrompt) systemPrompt = preset.prompts.find((p) => p.name === 'Main Prompt' && p.role === 'system');
    if (!systemPrompt) systemPrompt = preset.prompts.find((p) => p.role === 'system');
    if (systemPrompt && systemPrompt.content) {
      console.log(LOG_PREFIX + '使用补全预设:', presetName);
      return systemPrompt.content;
    }
  } catch (e) {
    console.warn(LOG_PREFIX + '获取补全预设失败:', e);
  }
  return null;
}

function getOutlineSystemPrompt(api) {
  const usePreset = !!document.getElementById('so-outline-use-preset')?.checked;
  const s = api.context.getSettings();
  const outlinePrompt = (typeof s.outlineSystemPrompt === 'string' && s.outlineSystemPrompt.trim())
    ? s.outlineSystemPrompt
    : OUTLINE_DEFAULT_SYSTEM_PROMPT;
  let basePrompt = outlinePrompt;
  if (usePreset) {
    const presetPrompt = getPresetSystemPrompt(api);
    if (presetPrompt) basePrompt = presetPrompt + '\n\n' + basePrompt;
  }
  const template = getTemplate(selectedTemplateId());
  return template && template.content ? basePrompt + '\n\n' + template.content : basePrompt;
}

function getPlotGuideBookName(ctx) {
  const charName = ctx && ctx.name2;
  return charName ? charName + '-剧情指导' : '';
}

function isPlotGuideEntry(entry) {
  const comment = String((entry && entry.comment) || '');
  return comment === '剧情指导' || /^剧情指导\d+$/.test(comment);
}

function getPlotEntriesFromWorldInfoData(data) {
  const entries = Array.isArray(data) ? data : Object.values((data && data.entries) || {});
  return entries.filter((entry) =>
    entry &&
    entry.disable !== true &&
    entry.enabled !== false &&
    isPlotGuideEntry(entry) &&
    typeof entry.content === 'string' &&
    entry.content.trim()
  );
}

async function loadPlotGuideEntries(bookName, ctx) {
  if (!bookName) return [];
  try {
    if (ctx && typeof ctx.loadWorldInfo === 'function') {
      const data = await ctx.loadWorldInfo(bookName);
      const entries = getPlotEntriesFromWorldInfoData(data);
      if (entries.length) return entries;
    }
  } catch (e) {
    // 书不存在或当前 ST 上下文不暴露 loadWorldInfo 时继续走 TavernHelper 兜底。
  }

  const pwin = window.parent || window;
  const apis = [pwin.TavernHelper, pwin.TavernHelper_API_ACU].filter(Boolean);
  for (const api of apis) {
    if (typeof api.getLorebookEntries !== 'function') continue;
    try {
      const entries = getPlotEntriesFromWorldInfoData(await api.getLorebookEntries(bookName));
      if (entries.length) return entries;
    } catch (e) {
      // 兜底 API 读不到该书时尝试下一个来源。
    }
  }
  return [];
}

async function stripPlotGuide(worldInfo, ctx) {
  if (!worldInfo || !String(worldInfo).trim()) return worldInfo;
  try {
    const entries = await loadPlotGuideEntries(getPlotGuideBookName(ctx), ctx);
    if (!entries.length) return worldInfo;
    let stripped = String(worldInfo);
    for (const entry of entries) {
      const content = String(entry.content || '').trim();
      if (content && stripped.includes(content)) stripped = stripped.split(content).join('');
    }
    return stripped.replace(/\n{3,}/g, '\n\n').trim();
  } catch (e) {
    console.warn(LOG_PREFIX + '剧情指导世界书剔除失败:', e);
    return worldInfo;
  }
}

export async function buildOutlineSend(userText, ctx, api) {
  const settings = api.context.getSettings();
  const parts = [getOutlineSystemPrompt(api)];

  try {
    if (settings && settings.includeCard) {
      const card = api.context.buildCardSection(ctx);
      if (card) parts.push(card);
    }
  } catch (e) {
    console.warn(LOG_PREFIX + '构建角色卡上下文失败:', e);
  }

  try {
    const bookName = getPlotGuideBookName(ctx);
    const excludeBooks = bookName ? [bookName] : [];
    const scanText = await buildOutlineScanText(userText, api);
    let worldInfo = await api.context.buildWorldInfo({ excludeBooks, extraScanText: scanText || undefined });
    worldInfo = await stripPlotGuide(worldInfo, ctx);
    if (worldInfo) parts.push('=== 世界书 / 设定 ===\n' + worldInfo);
  } catch (e) {
    console.warn(LOG_PREFIX + '构建世界书上下文失败:', e);
  }

  try {
    const transcript = await buildOutlineTranscript(ctx, api);
    if (transcript) parts.push('=== 故事对话记录（最新的在最后）===\n' + transcript);
  } catch (e) {
    console.warn(LOG_PREFIX + '构建故事对话记录失败:', e);
  }

  let system = parts.filter(Boolean).join('\n\n');
  if (ctx && typeof ctx.substituteParams === 'function') {
    try {
      system = ctx.substituteParams(system);
    } catch (e) {
      console.warn(LOG_PREFIX + '宏替换失败，保留原文:', e);
    }
  }

  return { system, messages: buildMessages(userText, api) };
}

// 世界书绿灯（选择性条目）靠关键词激活，本体的扫描底是主聊天 ctx.chat；大纲模式下讨论住独立
// outline 房间、当前输入也只走 messages，两者都进不了主聊天扫描窗——绿条关键词因此永远扫不到。
// 这里把大纲房间最近几轮问答（窗口 = ST 世界书扫描深度，同侧聊 sideChatScanText 语义）+ 当前输入
// 折成 extraScanText，交给 buildWorldInfo('st'/'char') 并进扫描（本体 foldExtraScanText 老轨），
// 让「大纲里提到什么」就能照常激活对应绿条。纯函数可单测（传假 api 即可）。
async function buildOutlineScanText(userText, api) {
  const rounds = [];
  if (api.unsafe && typeof api.unsafe.eval === 'function') {
    try {
      const list = api.unsafe.eval(
        '[...convo].filter(m => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim())'
      );
      if (Array.isArray(list)) rounds.push(...list);
    } catch (e) {
      console.warn(LOG_PREFIX + '通过unsafe.eval读取大纲房间记录失败:', e);
    }
  }

  let depth = 2;   // ST world_info_depth 默认值；本体 getWiScanDepth 不可用时兜底
  if (api.unsafe && typeof api.unsafe.eval === 'function') {
    try {
      const n = Number(await api.unsafe.eval('getWiScanDepth()'));
      if (Number.isFinite(n) && n > 0) depth = n;
    } catch (e) { /* 本体未暴露该函数时用默认扫描深度 */ }
  }

  const texts = rounds.slice(-depth).map((m) => String(m.content).trim());
  const cur = toPlainText(userText).trim();
  if (cur) texts.push(cur);   // 当前这条输入还没进 convo，手动补上——绿条按「用户刚提了什么」激活
  return texts.filter(Boolean).join('\n');
}

// 把可能的多模态消息内容（string 或 {type:'text'|'image_url'} 数组）压成纯文本，供世界书扫描等只认文本的场景用。
function toPlainText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((p) => (p && p.type === 'text' && typeof p.text === 'string') ? p.text : '')
      .filter(Boolean)
      .join('\n');
  }
  return String(content == null ? '' : content);
}

// 主聊天输出 → 大纲输入的唯一过滤点：按主聊天同款规则（ST 正则引擎）清洗后再进请求。
// AI 轮走 AI_OUTPUT（即「主聊天的 ai 输出正则」——如 ARYN-16 只把 <ARYN-正文区> 等内容留下）、
// 用户轮走 USER_INPUT，与主聊天构建提示词时逐条跑正则一致；不受「应用剧情正则」开关限制
// （该开关只管主插件自身其它正则用途）。正则引擎不可用时回退到原样记录。
async function buildOutlineTranscript(ctx, api) {
  if (api && api.unsafe && typeof api.unsafe.eval === 'function') {
    try {
      await api.unsafe.eval('loadRegexEngine()');
      const turns = await api.unsafe.eval('buildTranscriptTurns(getCtx(), Object.assign({}, getSettings(), { applyRegex: true }), false)');
      if (Array.isArray(turns) && turns.length) {
        let bbs = '';
        try { bbs = await api.unsafe.eval('buildBbsHistorySection(getBbsHistoryText())'); } catch (e) { /* 老版本无柏宝桥 */ }
        const t = turns.map((l) => l.name + ': ' + l.text).join('\n\n');
        return [bbs, t].filter(Boolean).join('\n\n');
      }
    } catch (e) {
      console.warn(LOG_PREFIX + '主聊天记录正则过滤失败，回退到默认构建:', e);
    }
  }
  try {
    return api.context.buildTranscript(ctx);
  } catch (e) {
    return '';
  }
}

// 按酒馆的多模态消息约定组装用户消息内容：有附件时 content 变数组
// [{type:'text',text}, {type:'image_url',image_url:{url:dataUrl}}]——ST 聊天发图同款格式，
// 直连 / 连接配置文件两条发送通道都原样透传，视觉模型即可读取。
function buildUserContent(userText, image) {
  const text = String(userText || '');
  if (!image || !image.dataUrl) return text;
  const parts = [];
  if (text.trim()) parts.push({ type: 'text', text });
  parts.push({ type: 'image_url', image_url: { url: image.dataUrl } });
  return parts;
}

function buildMessages(userText, api) {
  const includeAllChat = document.getElementById('so-outline-include-all-chat')?.checked;
  const image = resolveSendImage();   // 待发附件 > 同一条消息上次的图（编辑/重试不丢图）
  const userContent = buildUserContent(userText, image);
  if (!includeAllChat || !api.unsafe || typeof api.unsafe.eval !== 'function') {
    return [{ role: 'user', content: userContent }];
  }
  try {
    const rounds = api.unsafe.eval(
      '[...convo].filter(m => m && (m.role === "user" || m.role === "assistant")).slice(0, -1)'
    );
    if (Array.isArray(rounds) && rounds.length) {
      const msgs = rounds.map(m => ({ role: m.role, content: m.content }));
      msgs.push({ role: 'user', content: userContent });
      return msgs;
    }
  } catch (e) {
    console.warn(LOG_PREFIX + '通过unsafe.eval读取convo历史失败:', e);
  }
  return [{ role: 'user', content: userContent }];
}
