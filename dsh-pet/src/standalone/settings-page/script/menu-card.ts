/**
 * 「右键菜单」卡：按共享菜单目录生成已显示 / 未显示两段，点击切换、拖动排序。
 *
 * 只改 state.globals.menu，随页面保存一并提交；菜单目录由 core 注入，页面不维护第二份清单。
 * @module dsh-pet/src/standalone/settings-page/script/menu-card
 */

/** 生成右键菜单卡片段。 */
export function menuCardScript(): string {
  return `
let menuCardCloser = null;

function closeMenuCard() {
  if (menuCardCloser) menuCardCloser();
}

function menuRows(selected) {
  const picked = [];
  for (const raw of Array.isArray(selected) ? selected : []) {
    const id = typeof raw === 'string' ? raw.trim() : '';
    if (MENU_ORDER.indexOf(id) >= 0 && picked.indexOf(id) < 0) picked.push(id);
  }
  const row = (id, on) => ({
    id: id,
    label: MENU_LABELS[id] || id,
    desktopOnly: MENU_DESKTOP_ONLY.indexOf(id) >= 0,
    on: on,
  });
  if (picked.length === 0) return MENU_ORDER.map((id) => row(id, true));
  const on = new Set(picked);
  return picked.map((id) => row(id, true)).concat(MENU_ORDER.filter((id) => !on.has(id)).map((id) => row(id, false)));
}

function menuSelectionConfig(rows) {
  const ids = rows.filter((row) => row.on).map((row) => row.id);
  const isDefault = ids.length === MENU_ORDER.length && ids.every((id, index) => id === MENU_ORDER[index]);
  return isDefault ? [] : ids;
}

function setMenuRowOn(rows, id, on) {
  const row = rows.find((item) => item.id === id);
  if (!row || row.on === on) return rows.slice();
  const rest = rows.filter((item) => item.id !== id);
  const shownCount = rest.filter((item) => item.on).length;
  rest.splice(on ? shownCount : rest.length, 0, Object.assign({}, row, { on: on }));
  return rest;
}

function moveMenuRow(rows, sourceId, targetId) {
  const shown = rows.filter((row) => row.on);
  const hidden = rows.filter((row) => !row.on);
  const from = shown.findIndex((row) => row.id === sourceId);
  const to = shown.findIndex((row) => row.id === targetId);
  if (from < 0 || to < 0 || from === to) return rows.slice();
  const next = shown.slice();
  const moved = next.splice(from, 1)[0];
  next.splice(to, 0, moved);
  return next.concat(hidden);
}

function menuCard() {
  const summary = make('button', {
    type: 'button',
    class: 'dsh-pet-cfg__btn is-sm dsh-pet-cfg__menuSummary',
    'aria-haspopup': 'dialog',
    'aria-expanded': 'false',
  });
  const summaryText = make('span');
  summary.append(summaryText, make('span', { class: 'dsh-pet-cfg__menuCaret', text: '▾' }));

  let panel = null;
  let open = false;
  let dragId = null;

  const paintSummary = (rows) => {
    summaryText.textContent = '已选 ' + rows.filter((row) => row.on).length + ' 项';
  };

  function item(row, isShown, rows) {
    const node = make('div', {
      class: 'dsh-pet-cfg__menuItem' + (isShown ? '' : ' is-hidden'),
      'data-menu-id': row.id,
    });
    if (isShown) {
      const grip = make('span', {
        class: 'dsh-pet-cfg__menuGrip',
        role: 'button',
        tabIndex: '0',
        'aria-label': '拖动排序',
        title: '拖动排序',
        draggable: 'true',
        text: '⠿',
      });
      grip.addEventListener('click', (event) => {
        if (event && event.stopPropagation) event.stopPropagation();
      });
      grip.addEventListener('dragstart', (event) => {
        dragId = row.id;
        if (event && event.dataTransfer && event.dataTransfer.setData) {
          event.dataTransfer.setData('text/plain', row.id);
        }
      });
      grip.addEventListener('dragend', () => {
        dragId = null;
      });
      node.append(grip);
      node.addEventListener('dragover', (event) => {
        if (!dragId || dragId === row.id) return;
        if (event && event.preventDefault) event.preventDefault();
      });
      node.addEventListener('drop', (event) => {
        if (!dragId || dragId === row.id) return;
        if (event && event.preventDefault) event.preventDefault();
        state.globals.menu = menuSelectionConfig(moveMenuRow(rows, dragId, row.id));
        dragId = null;
        markDirty(true);
        renderPanel();
      });
    }
    node.append(make('span', { class: 'dsh-pet-cfg__menuName', text: row.label }));
    if (row.desktopOnly) node.append(make('span', { class: 'dsh-pet-cfg__menuTag', text: '桌面' }));
    node.addEventListener('click', () => {
      state.globals.menu = menuSelectionConfig(setMenuRowOn(rows, row.id, !row.on));
      markDirty(true);
      renderPanel();
    });
    return node;
  }

  function renderPanel() {
    const rows = menuRows(state.globals.menu);
    paintSummary(rows);
    if (!panel) return;
    panel.textContent = '';
    const shown = rows.filter((row) => row.on);
    const hidden = rows.filter((row) => !row.on);
    const list = make('div', { class: 'dsh-pet-cfg__menuList' });
    list.append(make('div', { class: 'dsh-pet-cfg__menuSect', text: '已显示' }));
    for (const row of shown) list.append(item(row, true, rows));
    if (hidden.length > 0) {
      list.append(make('div', { class: 'dsh-pet-cfg__menuSect is-second', text: '未显示' }));
      for (const row of hidden) list.append(item(row, false, rows));
    }
    const reset = button('恢复默认', () => {
      state.globals.menu = [];
      markDirty(true);
      renderPanel();
    });
    const body = make('div', { class: 'dsh-pet-cfg__menuBody' }, [
      list,
      make('div', { class: 'dsh-pet-cfg__menuFoot' }, [reset]),
    ]);
    panel.append(body);
  }

  function placePanel() {
    if (!panel) return;
    const rect = summary.getBoundingClientRect();
    const width = 300;
    const left = Math.max(8, Math.min(window.innerWidth - width - 8, rect.right - width));
    const below = window.innerHeight - rect.bottom - 8;
    const above = rect.top - 8;
    const useBelow = below >= 200 || below >= above;
    const height = Math.min(360, Math.max(160, useBelow ? below : above));
    panel.style.left = Math.round(left) + 'px';
    panel.style.width = width + 'px';
    panel.style.maxHeight = Math.round(height) + 'px';
    if (useBelow) {
      panel.style.top = Math.round(rect.bottom + 4) + 'px';
      panel.style.bottom = '';
    } else {
      panel.style.top = Math.round(Math.max(8, rect.top - height - 4)) + 'px';
      panel.style.bottom = '';
    }
  }

  function onPointerDown(event) {
    if (panel && panel.contains(event.target)) return;
    if (summary.contains(event.target)) return;
    closePanel();
  }

  function onKey(event) {
    if (event.key === 'Escape') closePanel();
  }

  function onDetach(event) {
    if (panel && event.target && panel.contains(event.target)) return;
    closePanel();
  }

  function closePanel() {
    if (!open) return;
    open = false;
    if (panel) panel.remove();
    document.removeEventListener('pointerdown', onPointerDown, true);
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('scroll', onDetach, true);
    window.removeEventListener('resize', onDetach);
    summary.setAttribute('aria-expanded', 'false');
    if (menuCardCloser === closePanel) menuCardCloser = null;
  }

  function openPanel() {
    closeMenu();
    if (!panel) {
      panel = make('div', { class: 'dsh-pet-cfg__menuPanel', role: 'dialog', 'aria-label': '右键菜单' });
    }
    renderPanel();
    document.body.append(panel);
    open = true;
    summary.setAttribute('aria-expanded', 'true');
    placePanel();
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('scroll', onDetach, true);
    window.addEventListener('resize', onDetach);
    menuCardCloser = closePanel;
  }

  summary.addEventListener('click', () => {
    if (open) closePanel();
    else openPanel();
  });
  paintSummary(menuRows(state.globals.menu));
  return card('右键菜单', '点击隐藏或恢复，拖动调整一级菜单顺序。', [], summary);
}
`;
}
