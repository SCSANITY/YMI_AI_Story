// Keep focus on the combobox while browsing options, including on touch screens.
export function bindFlagPicker({root, trigger, list, arrow, options, current, choose, emptyText}) {
  const editable = trigger.tagName === 'INPUT';
  let visible = [], index = -1;
  function highlight(next) {
    index = next;
    Array.from(list.children).forEach((row, i) => row.classList.toggle('highlight', i === index));
    const active = list.children[index];
    if (active && index >= 0) {
      trigger.setAttribute('aria-activedescendant', active.id);
      active.scrollIntoView({block:'nearest'});
    } else trigger.removeAttribute('aria-activedescendant');
  }
  function close() {
    list.hidden = true;
    trigger.setAttribute('aria-expanded','false');
    trigger.removeAttribute('aria-activedescendant');
    arrow?.setAttribute('aria-expanded','false');
  }
  function open(filter='') {
    const term = filter.trim().toLocaleLowerCase();
    visible = options().filter(o => [o.label,o.value,o.region].some(t => t.toLocaleLowerCase().includes(term)));
    index = -1;
    list.replaceChildren();
    trigger.removeAttribute('aria-activedescendant');
    for (const [i, o] of visible.entries()) {
      const row = document.createElement('span'), flag = document.createElement('img');
      row.setAttribute('role','option');
      row.id = list.id + '-' + i;
      row.dataset.index = i;
      row.setAttribute('aria-selected',String(o.value === current()));
      flag.alt = ''; flag.src = '/flags/' + o.region.toLowerCase() + '.svg';
      row.append(flag,document.createTextNode(o.label)); list.append(row);
    }
    if (!visible.length) list.textContent = emptyText();
    list.hidden = false;
    trigger.setAttribute('aria-expanded','true');
    arrow?.setAttribute('aria-expanded','true');
  }
  function select(i) {
    if (!visible[i]) return;
    choose(visible[i]); close(); trigger.focus({preventScroll:true});
  }
  trigger.onclick = () => { if (editable || list.hidden) open(); else close(); };
  if (editable) {
    trigger.addEventListener('focus', () => trigger.select());
    trigger.addEventListener('input', () => open(trigger.value));
  }
  if (arrow) arrow.onclick = () => { if (list.hidden) {trigger.focus(); open();} else close(); };
  list.onpointerdown = e => e.preventDefault();
  list.onclick = e => {const row=e.target.closest('[data-index]'); if(row) select(Number(row.dataset.index));};
  trigger.onkeydown = e => {
    if (e.key === 'Escape' && !list.hidden) {e.preventDefault();e.stopPropagation();close();}
    if (e.key === 'Tab') close();
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault(); if(list.hidden) open();
      if (visible.length) highlight((index + (e.key === 'ArrowDown' ? 1 : -1) + visible.length) % visible.length);
    }
    if (e.key === 'Enter' && !list.hidden) {e.preventDefault();select(index >= 0 ? index : 0);}
  };
  const outside = e => {if (!root.contains(e.target)) close();};
  document.addEventListener('pointerdown',outside,true);
  root.addEventListener('focusout',e => {if (e.relatedTarget && !root.contains(e.relatedTarget)) close();});
  return () => document.removeEventListener('pointerdown',outside,true);
}
