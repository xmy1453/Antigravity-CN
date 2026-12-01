import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';

const app = new App({ name: 'Antigravity 汉化', version: '1.1.0' }, {});

const state = {
  snapshot: null,
  busy: false,
  logs: [],
  dictQuery: '',
  dictMatches: [],
  initializedTab: false,
};

const $ = (id) => document.getElementById(id);

function addLog(text, level = 'info') {
  const time = new Date().toLocaleTimeString('zh-CN', { hour12: false });
  state.logs.unshift({ time, text, level });
  if (state.logs.length > 50) state.logs.pop();
  renderLogs();
}

function showToast(text, level = 'info') {
  const el = $('toast');
  el.textContent = text;
  el.className = `toast ${level}`;
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => {
    el.classList.add('hidden');
  }, 6000);
}

function setBusy(busy) {
  state.busy = busy;
  document.querySelectorAll('button').forEach((btn) => {
    if (!btn.classList.contains('tab')) {
      btn.disabled = busy;
    }
  });
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function switchTab(target) {
  document.querySelectorAll('.tab').forEach((t) => {
    const active = t.getAttribute('data-tab') === target;
    t.classList.toggle('active', active);
    t.setAttribute('aria-selected', String(active));
  });
  document.querySelectorAll('.tab-panel').forEach((p) => {
    p.classList.toggle('active', p.id === `panel-${target}`);
  });
  if (target === 'dictionary') {
    loadDictMatches($('dict-search').value);
  }
}

function renderDeferredBanner(results) {
  const banner = $('deferred-banner');
  const pending = (results || []).filter((r) => r.deferredScript || r.deferredCommand);
  if (pending.length === 0) {
    banner.classList.add('hidden');
    banner.innerHTML = '';
    return;
  }
  const first = pending[0];
  banner.classList.remove('hidden');
  banner.innerHTML = `
    <div><strong>文件当前被 Antigravity 进程占用：</strong>已安全生成暂存包与一键完成脚本。请双击以下脚本或在终端运行命令完成替换并重启：</div>
    <code>${escapeHtml(first.deferredScript || first.deferredCommand)}</code>
    <div style="margin-top:8px;">
      <button id="btn-copy-deferred" class="btn btn-sm btn-secondary" type="button">复制执行命令</button>
    </div>
  `;
  const copyBtn = $('btn-copy-deferred');
  if (copyBtn) {
    copyBtn.onclick = async () => {
      try {
        await navigator.clipboard.writeText(first.deferredCommand || first.deferredScript);
        showToast('已复制一键完成命令到剪贴板', 'success');
      } catch {
        showToast('复制失败，请手动选中上方路径或命令', 'error');
      }
    };
  }
}

function renderSnapshot(snap) {
  if (!snap) return;
  state.snapshot = snap;

  if (!state.initializedTab && snap.initialTab) {
    state.initializedTab = true;
    switchTab(snap.initialTab);
  }

  const list = snap.installations || [];
  const localizedCount = list.filter((i) => i.localized).length;
  $('stat-total').textContent = String(list.length);
  $('stat-localized').textContent = String(localizedCount);
  $('stat-dict').textContent = String(snap.dictionary?.stats?.totalExact || 0);

  $('toggle-ai-rule').checked = Boolean(snap.aiRule?.enabled);

  const container = $('installations-list');
  if (list.length === 0) {
    container.innerHTML = `<div class="empty-state">未自动检测到默认路径下的 Antigravity 2.0 或 Antigravity IDE。<br/>请在下方手动输入安装目录路径添加。</div>`;
  } else {
    container.innerHTML = list
      .map((item) => {
        const statusBadge =
          item.status === 'localized'
            ? '<span class="badge badge-success">已汉化</span>'
            : item.status === 'pending_apply'
              ? '<span class="badge badge-warn">待重启生效</span>'
              : '<span class="badge badge-neutral">未汉化</span>';

        const backupBadge = item.hasBackup
          ? '<span class="badge badge-info">已有无损备份</span>'
          : '';
        const lockBadge = item.locked
          ? '<span class="badge badge-warn">运行中占用</span>'
          : '';

        return `
          <div class="install-card" data-id="${escapeHtml(item.id)}">
            <div class="install-head">
              <div>
                <div class="install-title-row">
                  <span class="install-name">${escapeHtml(item.productName)}</span>
                  <span class="badge badge-info">${escapeHtml(item.typeLabel)}</span>
                  ${statusBadge}
                  ${backupBadge}
                  ${lockBadge}
                </div>
                <div class="install-meta">版本：v${escapeHtml(item.version)} · 路径：${escapeHtml(item.rootPath)}</div>
              </div>
              <div class="install-actions">
                <button class="btn btn-sm btn-primary" data-action="apply" data-id="${escapeHtml(item.id)}" type="button">
                  ${item.localized ? '重新应用汉化' : '一键汉化'}
                </button>
                <button class="btn btn-sm btn-danger-outline" data-action="revert" data-id="${escapeHtml(item.id)}" type="button" ${!item.localized && !item.hasBackup && !item.hasStaged ? 'disabled' : ''}>
                  取消汉化
                </button>
                ${item.isCustom ? `<button class="btn btn-sm btn-ghost" data-action="remove-path" data-path="${escapeHtml(item.rootPath)}" type="button">移除</button>` : ''}
              </div>
            </div>
          </div>
        `;
      })
      .join('');

    container.querySelectorAll('button[data-action]').forEach((btn) => {
      btn.onclick = () => {
        const action = btn.getAttribute('data-action');
        if (action === 'apply') handleApply({ targetId: btn.getAttribute('data-id') });
        else if (action === 'revert') handleRevert({ targetId: btn.getAttribute('data-id') });
        else if (action === 'remove-path') handleManagePath('remove', btn.getAttribute('data-path'));
      };
    });
  }

  const cats = snap.dictionary?.categories || [];
  $('dict-categories').innerHTML = cats
    .map((c) => `<div class="cat-pill"><strong>${escapeHtml(c.label)}</strong> · ${c.count} 条</div>`)
    .concat([
      `<div class="cat-pill"><strong>动态句式</strong> · ${snap.dictionary?.stats?.totalPatterns || 0} 条</div>`,
      `<div class="cat-pill"><strong>自定义词条</strong> · ${snap.dictionary?.stats?.totalCustom || 0} 条</div>`,
    ])
    .join('');

  if (snap.results) {
    renderDeferredBanner(snap.results);
  }
}

function renderDictMatches(matches) {
  const table = $('dict-table');
  if (!matches || matches.length === 0) {
    table.innerHTML = `<div class="empty-state" style="border:none;">未匹配到词条</div>`;
    return;
  }
  table.innerHTML = matches
    .map(
      (m) => `
      <div class="dict-row">
        <span class="dict-en">${escapeHtml(m.en)}</span>
        <span>${escapeHtml(m.zh)} ${m.isCustom ? '<span class="badge badge-info">自定义</span>' : ''}</span>
        <div class="dict-row-actions">
          <button class="btn btn-sm btn-ghost" data-edit-en="${escapeHtml(m.en)}" data-edit-zh="${escapeHtml(m.zh)}" type="button">编辑</button>
          ${
            m.isCustom
              ? `<button class="btn btn-sm btn-danger-outline" data-del-en="${escapeHtml(m.en)}" type="button">删除</button>`
              : ''
          }
        </div>
      </div>
    `
    )
    .join('');

  table.querySelectorAll('button[data-edit-en]').forEach((btn) => {
    btn.onclick = () => {
      $('dict-en').value = btn.getAttribute('data-edit-en');
      $('dict-zh').value = btn.getAttribute('data-edit-zh');
      $('dict-zh').focus();
    };
  });

  table.querySelectorAll('button[data-del-en]').forEach((btn) => {
    btn.onclick = async () => {
      const en = btn.getAttribute('data-del-en');
      await saveCustomEntry(en, null);
    };
  });
}

function renderLogs() {
  const container = $('log-list');
  if (state.logs.length === 0) {
    container.innerHTML = `<div class="empty-state">暂无操作记录。</div>`;
    return;
  }
  container.innerHTML = state.logs
    .map(
      (l) => `<div class="log-item"><span class="log-time">[${escapeHtml(l.time)}]</span>${escapeHtml(l.text)}</div>`
    )
    .join('');
}

async function callTool(name, args = {}) {
  const res = await app.callServerTool({ name, arguments: args });
  if (res.isError) {
    const errText = res.content?.map((c) => c.text).join('\n') || '工具调用失败';
    throw new Error(errText);
  }
  return res;
}

async function refreshAll() {
  setBusy(true);
  try {
    const res = await callTool('detect_installations', {});
    if (res.structuredContent) renderSnapshot(res.structuredContent);
    addLog('已完成本机 Antigravity 安装目录扫描');
  } catch (err) {
    showToast(err.message, 'error');
    addLog(`扫描失败: ${err.message}`, 'error');
  } finally {
    setBusy(false);
  }
}

async function handleApply(args) {
  setBusy(true);
  try {
    const res = await callTool('apply_localization', args);
    const msg = res.content?.map((c) => c.text).join('\n') || '汉化完成';
    if (res.structuredContent) renderSnapshot(res.structuredContent);
    showToast(msg, 'success');
    addLog(msg, 'success');
  } catch (err) {
    showToast(err.message, 'error');
    addLog(`汉化失败: ${err.message}`, 'error');
  } finally {
    setBusy(false);
  }
}

async function handleRevert(args) {
  setBusy(true);
  try {
    const res = await callTool('revert_localization', args);
    const msg = res.content?.map((c) => c.text).join('\n') || '已取消汉化';
    if (res.structuredContent) renderSnapshot(res.structuredContent);
    showToast(msg, 'success');
    addLog(msg, 'success');
  } catch (err) {
    showToast(err.message, 'error');
    addLog(`取消汉化失败: ${err.message}`, 'error');
  } finally {
    setBusy(false);
  }
}

async function handleManagePath(mode, targetPath) {
  if (!targetPath || !targetPath.trim()) {
    showToast('请输入有效的 Antigravity 安装路径', 'error');
    return;
  }
  setBusy(true);
  try {
    const res = await callTool('manage_custom_path', { mode, targetPath: targetPath.trim() });
    if (res.structuredContent) renderSnapshot(res.structuredContent);
    if (mode === 'add') $('input-custom-path').value = '';
    const msg = res.content?.map((c) => c.text).join('\n') || '已更新路径';
    showToast(msg, 'success');
    addLog(msg, 'success');
  } catch (err) {
    showToast(err.message, 'error');
    addLog(err.message, 'error');
  } finally {
    setBusy(false);
  }
}

async function loadDictMatches(query = '') {
  try {
    const onlyCustom = Boolean($('dict-only-custom')?.checked);
    const res = await callTool('get_dictionary', { query, onlyCustom });
    if (res.structuredContent) {
      state.dictMatches = res.structuredContent.matches || [];
      renderDictMatches(state.dictMatches);
    }
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function saveCustomEntry(en, zh) {
  setBusy(true);
  try {
    await callTool('update_custom_dictionary', { entries: { [en]: zh } });
    showToast(zh ? `已添加词条: ${en} → ${zh}` : `已删除自定义词条: ${en}`, 'success');
    addLog(zh ? `更新自定义词条: ${en} → ${zh}` : `删除自定义词条: ${en}`);
    await loadDictMatches($('dict-search').value);
    await refreshAll();
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    setBusy(false);
  }
}

async function handlePreviewImport() {
  const content = $('dict-import-text').value;
  if (!content.trim()) {
    showToast('请先粘贴词典内容或选择本地文件', 'error');
    return;
  }
  setBusy(true);
  try {
    const res = await callTool('preview_import_dictionary', { content });
    const p = res.structuredContent;
    const box = $('dict-import-preview');
    box.classList.remove('hidden');
    const sampleHtml = (p.sample || [])
      .map((s) => `<div><code>${escapeHtml(s.en)}</code> → ${escapeHtml(s.zh)}</div>`)
      .join('');
    box.innerHTML = `
      <div><strong>自动识别格式：</strong>${escapeHtml(p.format)} · 共解析出 <strong>${p.count}</strong> 条词条${p.skippedLines ? `（跳过 ${p.skippedLines} 行）` : ''}</div>
      <div style="margin-top:4px;">${sampleHtml}</div>
    `;
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    setBusy(false);
  }
}

async function handleBatchImport() {
  const content = $('dict-import-text').value;
  if (!content.trim()) {
    showToast('请先粘贴词典内容或选择本地文件', 'error');
    return;
  }
  const replace = Boolean($('dict-import-replace').checked);
  setBusy(true);
  try {
    const res = await callTool('import_dictionary', { content, replace });
    const msg = res.content?.map((c) => c.text).join('\n') || '导入成功';
    if (res.structuredContent) renderSnapshot(res.structuredContent);
    $('dict-import-text').value = '';
    $('dict-import-preview').classList.add('hidden');
    showToast(msg, 'success');
    addLog(msg, 'success');
    await loadDictMatches($('dict-search').value);
  } catch (err) {
    showToast(err.message, 'error');
    addLog(`导入失败: ${err.message}`, 'error');
  } finally {
    setBusy(false);
  }
}

async function handleExport(mode) {
  const scope = $('dict-export-scope').value;
  const format = $('dict-export-format').value;
  const filePath = mode === 'save' ? $('dict-export-path').value.trim() : undefined;

  if (mode === 'save' && !filePath) {
    showToast('请输入要保存的本地文件路径（如 D:\\antigravity-dict.json）', 'error');
    return;
  }

  setBusy(true);
  try {
    const res = await callTool('export_dictionary', { scope, format, filePath });
    const exp = res.structuredContent?.exportResult;
    if (!exp) throw new Error('导出内容为空');

    if (mode === 'save') {
      const msg = res.content?.map((c) => c.text).join('\n') || '导出成功';
      showToast(msg, 'success');
      addLog(msg, 'success');
    } else if (mode === 'copy') {
      await navigator.clipboard.writeText(exp.content);
      showToast(`已复制 ${exp.count} 条词条到剪贴板（${format}）`, 'success');
      addLog(`复制导出词典: ${scope} / ${format} (${exp.count} 条)`);
    } else if (mode === 'download') {
      const filename = `antigravity-cn-${scope}${exp.ext}`;
      const blob = new Blob([exp.content], { type: `${exp.mimeType};charset=utf-8` });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast(`已触发下载 ${filename}（共 ${exp.count} 条）`, 'success');
      addLog(`下载导出词典: ${filename} (${exp.count} 条)`);
    }
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    setBusy(false);
  }
}

// Wire UI events
document.querySelectorAll('.tab').forEach((tab) => {
  tab.onclick = () => switchTab(tab.getAttribute('data-tab'));
});

$('btn-refresh').onclick = () => refreshAll();
$('btn-apply-all').onclick = () => handleApply({ all: true });
$('btn-revert-all').onclick = () => handleRevert({ all: true });
$('btn-add-path').onclick = () => handleManagePath('add', $('input-custom-path').value);

$('toggle-ai-rule').onchange = async (e) => {
  const enabled = e.target.checked;
  setBusy(true);
  try {
    const res = await callTool('toggle_ai_chinese_rule', { enabled });
    if (res.structuredContent) renderSnapshot(res.structuredContent);
    const msg = res.content?.map((c) => c.text).join('\n') || '规则状态已更新';
    showToast(msg, 'success');
    addLog(msg);
  } catch (err) {
    e.target.checked = !enabled;
    showToast(err.message, 'error');
  } finally {
    setBusy(false);
  }
};

async function submitQuickAdd() {
  const en = $('dict-en').value.trim();
  const zh = $('dict-zh').value.trim();
  if (!en || !zh) {
    showToast('请同时填写英文原文与中文译文', 'error');
    return;
  }
  await saveCustomEntry(en, zh);
  $('dict-en').value = '';
  $('dict-zh').value = '';
  $('dict-en').focus();
}

$('btn-dict-save').onclick = submitQuickAdd;
$('dict-zh').onkeydown = (e) => {
  if (e.key === 'Enter') submitQuickAdd();
};

$('dict-import-file').onchange = async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    $('dict-import-text').value = text;
    showToast(`已载入文件 ${file.name}，正在自动识别格式...`, 'info');
    await handlePreviewImport();
  } catch (err) {
    showToast(`读取文件失败: ${err.message}`, 'error');
  } finally {
    e.target.value = '';
  }
};

$('btn-dict-preview').onclick = handlePreviewImport;
$('btn-dict-import').onclick = handleBatchImport;
$('btn-dict-export-copy').onclick = () => handleExport('copy');
$('btn-dict-export-download').onclick = () => handleExport('download');
$('btn-dict-export-save').onclick = () => handleExport('save');

let searchTimer = null;
$('dict-search').oninput = (e) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => loadDictMatches(e.target.value), 180);
};
$('dict-only-custom').onchange = () => loadDictMatches($('dict-search').value);

// Register MCP App handlers BEFORE connect()
app.ontoolinput = () => {
  addLog('正在加载 Antigravity 汉化控制台...');
};

app.ontoolresult = (result) => {
  if (result?.structuredContent) {
    renderSnapshot(result.structuredContent);
  }
};

app.onhostcontextchanged = (ctx) => {
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
};

async function init() {
  try {
    await app.connect();
    const ctx = app.getHostContext();
    if (ctx?.theme) applyDocumentTheme(ctx.theme);
    if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
    if (!state.snapshot) {
      await refreshAll();
    }
  } catch (err) {
    showToast(`连接宿主失败: ${err.message}`, 'error');
  }
}

init();
