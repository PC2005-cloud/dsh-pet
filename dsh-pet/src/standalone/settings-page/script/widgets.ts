/**
 * 设置页表单控件：把「标签 + 控件 + 说明」的重复结构收成函数。
 *
 * 只造 DOM 并把编辑回调交回调用方，不持有状态、不发请求——状态归各面板片段。
 * 所有文本都走 textContent，页面里不拼 HTML 字符串，避免配置值被当成标记执行。
 * @module dsh-pet/src/standalone/settings-page/script/widgets
 */

/** 生成控件层片段。 */
export function widgetsScript(): string {
  return `
let tipBubble = null;
let tipCurrent = null;

function hideTip() {
  if (tipBubble) tipBubble.classList.remove('is-on');
  tipCurrent = null;
}

function tipTarget(node) {
  let current = node;
  while (current && current.nodeType === 1) {
    if (typeof current.getAttribute === 'function' && current.getAttribute('data-tip')) return current;
    current = current.parentNode;
  }
  return null;
}

function placeTip(event) {
  const gap = 10;
  const width = tipBubble.offsetWidth;
  const height = tipBubble.offsetHeight;
  const maxX = window.innerWidth;
  const maxY = window.innerHeight;
  let x = event.clientX + gap;
  if (x + width > maxX) x = event.clientX - gap - width;
  x = Math.min(Math.max(x, 0), Math.max(0, maxX - width));
  let y = event.clientY + gap;
  if (y + height > maxY) y = event.clientY - gap - height;
  y = Math.min(Math.max(y, 0), Math.max(0, maxY - height));
  tipBubble.style.left = x + 'px';
  tipBubble.style.top = y + 'px';
}

function showTip(target, event) {
  const text = target.getAttribute('data-tip');
  if (!text) return;
  if (!tipBubble || tipBubble.parentNode !== document.body) {
    tipBubble = make('div', { class: 'pet-cfg-tip', role: 'tooltip' });
    document.body.append(tipBubble);
  }
  tipBubble.textContent = text;
  tipBubble.classList.add('is-on');
  placeTip(event);
  tipCurrent = target;
}

function wireTips() {
  document.addEventListener('pointerover', (event) => {
    const target = tipTarget(event.target);
    if (!target || target === tipCurrent) return;
    showTip(target, event);
  });
  document.addEventListener('pointerout', (event) => {
    const from = tipTarget(event.target);
    if (!from) return;
    if (tipTarget(event.relatedTarget) === from) return;
    hideTip();
  });
  document.addEventListener('pointerdown', hideTip);
  document.addEventListener('scroll', hideTip, true);
}

function q(hint) {
  return make('i', {
    class: 'dsh-pet-cfg__q',
    'data-tip': hint,
    'aria-label': hint,
    role: 'img',
    text: '?',
  });
}

function fieldRow(id, label, control, hint) {
  return make('div', { class: 'dsh-pet-cfg__field' }, [
    make('span', { class: 'dsh-pet-cfg__flabel' }, [label, hint ? q(hint) : null]),
    control,
  ]);
}

function textField(id, label, value, onChange, opts) {
  const input = make('input', { type: 'text', id: id, value: value, class: 'dsh-pet-cfg__inp' });
  if (opts && opts.maxLength) input.maxLength = opts.maxLength;
  if (opts && opts.disabled) input.disabled = true;
  if (opts && opts.placeholder) input.placeholder = opts.placeholder;
  if (opts && opts.secret) {
    input.type = 'password';
    input.autocomplete = 'new-password';
  }
  input.addEventListener('input', () => {
    onChange(input.value);
    markDirty(true);
  });
  return fieldRow(id, label, input, opts && opts.hint);
}

function numberField(id, label, value, onChange, opts) {
  const input = make('input', { type: 'number', id: id, value: String(value), class: 'dsh-pet-cfg__inp' });
  if (opts) {
    if (opts.min !== undefined) input.min = String(opts.min);
    if (opts.max !== undefined) input.max = String(opts.max);
    if (opts.step !== undefined) input.step = String(opts.step);
    if (opts.disabled) input.disabled = true;
    if (opts.readOnly) {
      input.readOnly = true;
      input.tabIndex = -1;
    }
  }
  input.addEventListener('input', () => {
    const parsed = Number(input.value);
    if (input.value === '' || !Number.isFinite(parsed)) return;
    onChange(parsed);
    markDirty(true);
  });
  return fieldRow(id, label, input, opts && opts.hint);
}

function selectField(id, label, value, options, onChange, hint) {
  const select = createSelect(options, value, (picked) => {
    onChange(picked);
    markDirty(true);
  }, { plugin: true });
  select.root.id = id;
  const labelId = id + '-label';
  select.root.firstElementChild.setAttribute('aria-labelledby', labelId);
  return make('div', { class: 'dsh-pet-cfg__field' }, [
    make('span', { class: 'dsh-pet-cfg__flabel', id: labelId }, [label, hint ? q(hint) : null]),
    select.root,
  ]);
}

function toggleRow(id, title, hint, checked, onChange) {
  const box = make('input', { type: 'checkbox', id: id, checked: checked });
  box.addEventListener('change', () => {
    onChange(box.checked);
    markDirty(true);
  });
  return make('div', { class: 'dsh-pet-cfg__toggle' }, [
    make('label', {}, [box, make('span', { text: title })]),
    hint ? q(hint) : null,
  ]);
}

function card(title, hint, kids, action) {
  return make('div', { class: 'dsh-pet-cfg__card' }, [
    make('div', { class: 'dsh-pet-cfg__cardHead' }, [
      make('span', { class: 'dsh-pet-cfg__cardTitle', text: title }),
      hint ? q(hint) : null,
      action
        ? make('div', { class: 'dsh-pet-cfg__cardActs' }, Array.isArray(action) ? action : [action])
        : null,
    ]),
  ].concat(kids || []));
}

function cfgGroup(title, kids) {
  return make('div', {
    class: 'dsh-pet-cfg__globalGroup',
    role: 'group',
    'aria-label': title,
  }, [
    make('div', { class: 'dsh-pet-cfg__globalGroupTitle', text: title }),
  ].concat(kids || []));
}

function button(text, onClick, opts) {
  const cls =
    'dsh-pet-cfg__btn' +
    (opts && opts.primary ? ' is-primary' : '') +
    (opts && opts.danger ? ' is-danger' : '') +
    (opts && opts.sm === false ? '' : ' is-sm');
  const node = make('button', { type: 'button', class: cls, text: text });
  node.addEventListener('click', onClick);
  return node;
}

function tabButton(text, selected, onClick) {
  const node = make('button', {
    type: 'button',
    class: 'dsh-pet-cfg__tab' + (selected ? ' is-active' : ''),
    text: text,
  });
  node.setAttribute('role', 'tab');
  node.setAttribute('aria-selected', selected ? 'true' : 'false');
  node.addEventListener('click', onClick);
  return node;
}

function cornerLabel(corner) {
  if (corner === 'top-left') return '左上角';
  if (corner === 'top-right') return '右上角';
  if (corner === 'bottom-left') return '左下角';
  return '右下角';
}

function displayLabel(display) {
  if (display === 'web') return '仅浏览器';
  if (display === 'desktop') return '仅桌面';
  if (display === 'both') return '两者都显示';
  return '都不显示';
}

function clampNumber(value, min, max, fallback) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}
`;
}
