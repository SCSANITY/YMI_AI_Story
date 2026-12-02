export function bindGiftPicker({root, trigger, list, arrow, options, current, choose, emptyText}) {
  const editable = trigger.tagName === 'INPUT';
  const languagePicker = root.id === 'languagePicker' || root.id === 'bookPicker';
  const lifetime = new AbortController();
  const listen = (el, type, fn, capture = false) =>
    el.addEventListener(type, fn, {signal:lifetime.signal, capture});
  const floating = typeof list.showPopover === 'function';
  if (floating) list.setAttribute('popover','manual');
  let visible = [], index = -1;

  function position() {
    if (!floating || list.hidden) return;
    const anchor = trigger.getBoundingClientRect();
    const viewport = window.visualViewport;
    const top = viewport?.offsetTop ?? 0;
    const left = viewport?.offsetLeft ?? 0;
    const width = viewport?.width ?? document.documentElement.clientWidth;
    const bottom = top + (viewport?.height ?? window.innerHeight);
    const menuWidth = Math.min(width - 24, Math.max(anchor.width, root.id === 'languagePicker' ? 208 : 164));
    const below = bottom - anchor.bottom - 12, above = anchor.top - top - 12;
    const menuHeight = languagePicker ? 286 : 246;
    const up = below < Math.min(menuHeight, list.scrollHeight + 2) && above > below;
    list.style.width = menuWidth + 'px';
    list.style.maxHeight = Math.min(menuHeight, Math.max(50, up ? above : below)) + 'px';
    list.style.left = Math.max(left + 8, Math.min(root.id === 'languagePicker' ? anchor.right - menuWidth : anchor.left, left + width - menuWidth - 8)) + 'px';
    list.style.top = (up ? anchor.top - list.offsetHeight - 5 : anchor.bottom + 5) + 'px';
  }
  function highlight(next) {
    index = next;
    const rows = list.querySelectorAll('[role=option]');
    rows.forEach((row, i) => row.classList.toggle('highlight', i === index));
    const active = rows[index];
    if (!active) {trigger.removeAttribute('aria-activedescendant');return;}
    trigger.setAttribute('aria-activedescendant',active.id);
    if (active.offsetTop < list.scrollTop) list.scrollTop = active.offsetTop;
    else if (active.offsetTop + active.offsetHeight > list.scrollTop + list.clientHeight)
      list.scrollTop = active.offsetTop + active.offsetHeight - list.clientHeight;
  }
  function close() {
    if (list.hidden) return;
    if (floating && list.matches(':popover-open')) list.hidePopover();
    list.hidden = true;
    trigger.setAttribute('aria-expanded','false');
    trigger.removeAttribute('aria-activedescendant');
    arrow?.setAttribute('aria-expanded','false');
    index = -1;
  }
  function open(filter = '') {
    const term = filter.trim().toLocaleLowerCase(), selected = current();
    visible = options().filter(o => [o.label,o.value,o.region].some(t => t?.toLocaleLowerCase().includes(term)));
    list.replaceChildren();
    for (const [i, o] of visible.entries()) {
      const row = document.createElement('span');
      row.setAttribute('role','option');
      row.id = list.id + '-' + i;
      row.dataset.index = i;
      row.setAttribute('aria-selected',String(o.value === selected));
      if (o.region) {
        const flag = document.createElement('img');
        flag.alt = ''; flag.src = '/flags/' + o.region.toLowerCase() + '.svg'; row.append(flag);
      }
      if (languagePicker) row.lang = o.value;
      row.append(document.createTextNode(o.label));list.append(row);
    }
    if (!visible.length) list.textContent = emptyText();
    list.hidden = false;
    if (floating && !list.matches(':popover-open')) list.showPopover();
    trigger.setAttribute('aria-expanded','true');
    arrow?.setAttribute('aria-expanded','true');
    position();
    highlight(term ? -1 : visible.findIndex(o => o.value === selected));
  }
  function select(i) {
    if (!visible[i]) return;
    close();choose(visible[i]);trigger.focus({preventScroll:true});
  }
  listen(trigger,'click',() => { if (list.hidden || editable) open(); else close(); });
  if (editable) {
    listen(trigger,'focus',() => trigger.select());
    listen(trigger,'input',() => open(trigger.value));
  }
  if (arrow) listen(arrow,'click',() => { if (list.hidden) {trigger.focus();trigger.setSelectionRange(0,0);open();} else close(); });
  listen(list,'pointerdown',e => {if(e.pointerType === 'mouse') e.preventDefault();});
  listen(list,'click',e => {const row=e.target.closest('[data-index]');if(row) select(Number(row.dataset.index));});
  listen(trigger,'keydown',e => {
    if (e.key === 'Escape' && !list.hidden) {e.preventDefault();e.stopPropagation();close();return;}
    if (e.key === 'Tab') {close();return;}
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();if (list.hidden) open();
      if (visible.length) highlight(index < 0 ? (e.key === 'ArrowDown' ? 0 : visible.length - 1)
        : (index + (e.key === 'ArrowDown' ? 1 : -1) + visible.length) % visible.length);
    }
    if ((e.key === 'Enter' || (!editable && e.key === ' ')) && !list.hidden) {e.preventDefault();select(index >= 0 ? index : 0);}
  });
  listen(document,'pointerdown',e => {if (!root.contains(e.target)) close();},true);
  listen(root,'focusout',e => {if (e.relatedTarget && !root.contains(e.relatedTarget)) close();});
  listen(document,'close',e => {if(e.target.contains(root)) close();},true);
  listen(window,'resize',position);
  if (window.visualViewport) listen(window.visualViewport,'resize',position);
  listen(document,'scroll',e => {if(!list.hidden && !list.contains(e.target)) position();},true);
  return () => { close();lifetime.abort(); };
}
