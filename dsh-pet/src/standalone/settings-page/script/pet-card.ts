/**
 * 单只宠物的卡片：选择器、增删与这只宠物的字段编辑（含头像行与人设）。
 *
 * 只改 state.pets 里的草稿，不直接写盘——保存与草稿装配见 ./pets。
 * @module dsh-pet/src/standalone/settings-page/script/pet-card
 */

/** 生成宠物卡片片段。 */
export function petCardScript(): string {
  return `
function addPet() {
  const list = currentPets();
  let index = list.length + 1;
  let id = (state.entry === 'main' ? 'pet-' : '') + index;
  while (list.some((pet) => pet.id === id)) {
    index += 1;
    id = (state.entry === 'main' ? 'pet-' : '') + index;
  }
  list.push({
    id: id,
    name: '新宠物',
    size: 462,
    display: 'none',
    balanceEnabled: true,
    whisperEnabled: true,
    workStatusEnabled: true,
    fixedEnabled: false,
    position: { corner: 'bottom-right', marginX: 40, marginY: 40 },
  });
  state.petIndex = list.length - 1;
  markDirty(true);
  renderPetsPanel();
}

async function removePet() {
  const list = currentPets();
  const pet = list[state.petIndex];
  if (!pet) return;
  if (list.length <= 1) {
    await confirmDialog({
      title: '不能删除最后一只',
      text:
        state.entry === 'main'
          ? '默认条目至少要留一只宠物：删到 0 会被宿主按非法拒绝，重开时还会退回内置的默认列表。'
          : '每个条目至少要留一只宠物：删到 0 会被宿主按非法拒绝。',
      confirmLabel: '知道了',
      cancelLabel: null,
    });
    return;
  }
  const confirmed = await confirmDialog({
    title: '删除宠物',
    text: '删除「' + (pet.name || pet.id) + '」？点保存后才会写盘。',
    confirmLabel: '删除',
    danger: true,
  });
  if (!confirmed) return;
  list.splice(state.petIndex, 1);
  state.petIndex = Math.max(0, Math.min(state.petIndex, list.length - 1));
  markDirty(true);
  renderPetsPanel();
}

function petCard() {
  const list = currentPets();
  const pet = list[state.petIndex];
  if (!pet) {
    return card('宠物配置', '编辑当前宠物的外观、显示位置与功能。', [
      make('p', { class: 'dsh-pet-cfg__note', text: '暂无宠物，点击「添加宠物」创建。' }),
      make('div', { class: 'dsh-pet-cfg__cardActs' }, [button('添加宠物', addPet)]),
    ]);
  }
  if (!pet.position) pet.position = { corner: 'bottom-right', marginX: 40, marginY: 40 };
  const children = [
    make('div', { class: 'dsh-pet-cfg__topRow' }, [
      avatarRow(pet),
      make('div', { class: 'dsh-pet-cfg__grid2' }, [
        textField('pet-name', '名字', pet.name || '', (value) => { pet.name = value; }, {
          maxLength: 50,
          hint: '显示名称；可重复，留空时使用宠物 id。',
        }),
        numberField('pet-size', '大小（宽度 px）', pet.size, (value) => { pet.size = value; }, {
          min: 1,
          step: 1,
          hint: '高度自动按宽度 × 9/16 计算。',
        }),
        numberField('pet-size-percent', '屏幕宽度上限（%）', pet.sizePercent === undefined ? 20 : pet.sizePercent, (value) => {
          pet.sizePercent = value;
        }, {
          min: 1,
          step: 1,
          hint: '最多占屏幕宽度的百分比；100 = 一屏宽。',
        }),
        selectField('pet-display', '显示位置', pet.display, DISPLAYS.map((value) => ({ value: value, label: displayLabel(value) })), (value) => { pet.display = value; }, 'web=浏览器 / desktop=桌面 / both=两者 / none=都不显示'),
      ]),
    ]),
    make('div', { class: 'dsh-pet-cfg__grid3' }, [
      selectField('pet-corner', '位置', pet.position.corner, CORNERS.map((value) => ({ value: value, label: cornerLabel(value) })), (value) => { pet.position.corner = value; }, '宠物贴近屏幕的哪个角。'),
      numberField('pet-margin-x', '水平偏移', pet.position.marginX, (value) => { pet.position.marginX = value; }, { step: 1, hint: '距所选角落的水平偏移（px）。' }),
      numberField('pet-margin-y', '垂直偏移', pet.position.marginY, (value) => { pet.position.marginY = value; }, { step: 1, hint: '距所选角落的垂直偏移（px）。' }),
    ]),
    make('div', { class: 'dsh-pet-cfg__grid4' }, [
      toggleRow('pet-balance', '余额功能', '启用余额气泡与余额动画。', pet.balanceEnabled !== false, (value) => { pet.balanceEnabled = value; }),
      toggleRow('pet-whisper', '碎碎念', '定时生成并显示一句碎碎念。', pet.whisperEnabled !== false, (value) => { pet.whisperEnabled = value; }),
      toggleRow('pet-work', '工作状态联动', '跟随会话状态切换动画与气泡，不调用模型。', pet.workStatusEnabled !== false, (value) => { pet.workStatusEnabled = value; }),
      toggleRow('pet-fixed', '宠物固定', '开启后宠物不会随机走动或转向。', pet.fixedEnabled === true, (value) => { pet.fixedEnabled = value; }),
    ]),
    fieldRow('pet-persona', '人设（可选）', personaWrap(pet), '人设正文；名字与时间会自动追加，留空跟随所属条目。'),
  ];
  return card('宠物配置', '编辑当前宠物的外观、显示位置与功能。', children, [
    button('保存', savePets, { primary: true }),
    button('删除', removePet, { danger: true }),
  ]);
}

/** 人设输入框连同右下角的字数统计；占位符用条目人设全文。 */
function personaWrap(pet) {
  const wrap = make('div', { class: 'dsh-pet-cfg__persona' });
  const area = make('textarea', { id: 'pet-persona', class: 'dsh-pet-cfg__inp dsh-pet-cfg__area' });
  area.value = typeof pet.whisperPrompt === 'string' ? pet.whisperPrompt : '';
  area.maxLength = 4000;
  area.rows = 3;
  const entryPrompt = state.prompts[state.entry] || '';
  area.placeholder = entryPrompt || '留空则没有系统提示词';
  const count = make('span', { class: 'dsh-pet-cfg__count', text: area.value.length + ' 字' });
  area.addEventListener('input', () => {
    const text = area.value.trim();
    if (text) pet.whisperPrompt = area.value;
    else delete pet.whisperPrompt;
    count.textContent = area.value.length + ' 字';
    markDirty(true);
  });
  wrap.append(area, count);
  return wrap;
}
`;
}
