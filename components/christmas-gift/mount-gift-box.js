import { giftLanguageOptions as languageOptions, giftLanguage } from '@/lib/christmas-gift-languages'
import { resolveCurrencyRegionOption } from '@/lib/currency-regions'
import { bindGiftPicker } from './gift-picker'
import { recipientAddressIssue } from '@/lib/shipping-address'
import { translations } from './translations'
import { MAX_CART_ITEM_QUANTITY } from '@/lib/cart-quantity'
import { createPhotoPreparation } from '@/lib/photo-preparation/controller'
import { createBrowserPhotoWorker } from '@/lib/photo-preparation/browser-worker'

export function mountGiftBox(container) {
  const preparation = createPhotoPreparation(createBrowserPhotoWorker());
  const previousLanguage = document.documentElement.lang;
  let disposed = false;
let language = 'en', bookLanguage = 'en';
try {
  const saved = localStorage.getItem('ymi-giftbox-ui');
  if (giftLanguage(saved)) language = saved;
} catch {}
function translate(key) {
  if (language === 'en' || !Object.hasOwn(translations,key)) return key;
  return translations[key][languageOptions.findIndex(option => option.value === language) - 1];
}
let selectLanguage;
function initLanguages(){
 const renderers=[];
 const walker=document.createTreeWalker(container,NodeFilter.SHOW_TEXT);
 while(walker.nextNode()){
   const node=walker.currentNode, original=node.data, key=original.trim();
   if(Object.hasOwn(translations,key))renderers.push(()=>node.data=original.replace(key,translate(key)));
 }
 for(const el of container.querySelectorAll('[placeholder],[alt],[aria-label]')){
   for(const attr of ['placeholder','alt','aria-label']){
     const key=el.getAttribute(attr);
     if(Object.hasOwn(translations,key))renderers.push(()=>el.setAttribute(attr,translate(key)));
   }
 }
 function render(){
   document.documentElement.lang=language;document.title=translate('The Christmas Gift Box · YMI Story');
   renderers.forEach(fn=>fn());
   updateAddressHint();
   renderGiftPhoto();
   updateCheckout();
   doors.forEach(d=>d.setAttribute('aria-label',translate(open?'Close the Christmas gift box':'Open the Christmas gift box')));
   playing(!audio.paused);socialPrompt();updateCount();
   if(chosen)byId('title').textContent=translate(chosen);
   refreshFieldError();
   byId('languageName').textContent = giftLanguage(language).short;
   byId('bookLanguageName').textContent = giftLanguage(bookLanguage).label;
   const selectedRegion = giftCountryCode();
   const regions = new Intl.DisplayNames([language], {type:'region'});
   for (const option of byId('countryOptions').options) {
     option.label = regions.of(option.dataset.region);
     if (selectedRegion === option.dataset.region) byId('country').value = option.label;
   }
 }
 selectLanguage = value => {
   language=value;
   try {localStorage.setItem('ymi-giftbox-ui',language)} catch {}
   render();
 };
 render();
}
const byId = id => document.getElementById(id);
const box = byId('box'), tray = byId('tray'), doors = [...document.querySelectorAll('.door')];
for(const door of doors) door.querySelector('.print').append(byId('face').content.cloneNode(true));
function drawCloth() {
  const canvases=document.querySelectorAll('.cover canvas');
  const w=box.clientWidth,h=box.clientHeight,scale=Math.min(devicePixelRatio,2);
  for(const canvas of canvases){canvas.width=w*scale;canvas.height=h*scale}
  const ctx=canvases[0].getContext('2d');ctx.scale(scale,scale);
  let seed=724;const random=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296);
  const gradient=ctx.createRadialGradient(w*.45,h*.28,10,w*.5,h*.5,Math.max(w,h)*.65);
  gradient.addColorStop(0,'#365b48');gradient.addColorStop(1,'#122f28');
  ctx.fillStyle=gradient;ctx.fillRect(0,0,w,h);
  for(let i=0;i<w*h/18;i++){ctx.fillStyle=random()>.5?'#ecdcb610':'#0b180f16';ctx.fillRect(random()*w,random()*h,1+random()*2,1)}
  const pad=Math.min(w,h)*.035;
  for(const offset of [0,4,10]){ctx.strokeStyle=offset===4?'#ae98636b':'#af986b';ctx.strokeRect(pad+offset,pad+offset,w-2*(pad+offset),h-2*(pad+offset))}
  function line(x,y,xx,yy,color){ctx.beginPath();ctx.strokeStyle=color;ctx.moveTo(x,y);ctx.lineTo(xx,yy);ctx.stroke()}
  for(let i=0;i<170;i++){const x=random()*w,y=random()*h;if(x<pad+12||x>w-pad-12||y<pad+12||y>h-pad-12||Math.abs(x-w/2)<w*.29&&y>h*.13&&y<h*.88)continue;const s=1+random()*3;line(x-s,y,x+s,y,'#d7ba82');line(x,y-s*1.5,x,y+s*1.5,'#d7ba82')}
  for(const flipX of [false,true])for(const flipY of [false,true]){
    ctx.save();ctx.translate(flipX?w:0,flipY?h:0);ctx.scale(flipX?-1:1,flipY?-1:1);ctx.translate(pad+12,pad+12);
    const unit=Math.min(w*.0024,h*.0017);ctx.scale(unit,unit);
    for(let i=0;i<29;i++){
      const t=i/28,x=4+141*t*t,y=4+95*(1-t)**2,a=-1.15+t*2.55+(random()-.5)*.55,L=20+random()*27;
      line(x,y,x+L*Math.cos(a),y+L*Math.sin(a),'#b1a16b');
      for(let j=2;j<L;j+=2.2)for(const side of [-1,1]){
        const px=x+j*Math.cos(a),py=y+j*Math.sin(a),angle=a+side*.55,length=(5+14*(1-j/L))*random()+4;
        line(px,py,px+length*Math.cos(angle),py+length*Math.sin(angle),random()>.5?'#beae78':'#839975')
      }
      if(i%4===0)for(let k=0;k<3;k++){ctx.beginPath();ctx.fillStyle='#b45744';ctx.arc(x+random()*9,y+random()*9,2.3,0,2*Math.PI);ctx.fill()}
    }ctx.restore()
  }
  for(const [fx,fy,r,col] of [[.19,.30,.037,'#ae4236'],[.115,.43,.022,'#ce9346'],[.82,.25,.027,'#dca959'],[.885,.37,.041,'#a64239']]){
    const x=w*fx,y=h*fy,size=Math.min(w,h)*r;
    ctx.fillStyle='#d1ae73';ctx.fillRect(x-0.6,pad+12,1.2,y-pad-size-12);
    const shine=ctx.createRadialGradient(x-size*.4,y-size*.45,0,x,y,size*1.1);
    shine.addColorStop(0,'#f3d59c');shine.addColorStop(.33,col);shine.addColorStop(1,'#673b29');
    ctx.fillStyle=shine;ctx.beginPath();ctx.arc(x,y,size,0,Math.PI*2);ctx.fill();
    ctx.fillStyle='#dabe89';ctx.fillRect(x-size*.22,y-size*1.13,size*.44,size*.19);
    ctx.beginPath();for(let j=0;j<=36;j++){const u=j/36,xx=x-size+2*size*u,yy=y+Math.sin(u*Math.PI*6)*size*.10; j?ctx.lineTo(xx,yy):ctx.moveTo(xx,yy)}ctx.strokeStyle='#f2dfb4';ctx.stroke()
  }
  for(const [fx,k] of [[.17,.78],[.22,1],[.79,.9]]) drawFir(ctx,w*fx,h*.84,Math.min(h*.18,w*.20)*k);
  canvases[1].getContext('2d').drawImage(canvases[0],0,0);
}
const clothObserver = new ResizeObserver(drawCloth);
clothObserver.observe(box);
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
let open=false,angle=0,frame=0;
const audio=byId('audio'),player=byId('player');
function playing(value){player.setAttribute('aria-pressed',String(value));byId('playlabel').textContent=translate(value?'Ⅱ Pause the song':'▷ Listen to the song')}
audio.onplay=()=>playing(true);audio.onpause=audio.onended=()=>playing(false);
player.onclick=async()=>{if(!audio.paused){audio.pause();return}try{await audio.play()}catch{byId('playlabel').textContent=translate('Retry song playback')}};
function position(value){angle=value;box.style.setProperty('--angle',value+'deg');box.style.setProperty('--dim',Math.max(0,.72*(1-Math.abs(value)/80)))}
function toggle(next){
  cancelAnimationFrame(frame);open=next;const start=angle,end=open?-68:0,overshoot=open?1.6:1.1;
  function finish(){position(end);tray.inert=!open;box.classList.toggle('opened',open);for(const d of doors){d.setAttribute('aria-label',translate(open?'Close the Christmas gift box':'Open the Christmas gift box'));d.setAttribute('aria-expanded',String(open))}}
  if(!open){audio.pause();audio.currentTime=0;tray.inert=true;for(const d of doors)d.inert=false}
  if(reduced.matches){finish();return}
  const time=performance.now(),duration=open?820:590;
  function step(now){const t=Math.min(1,(now-time)/duration);let v;
    if(open&&Math.abs(start)<3&&t<.17)v=start+(overshoot-start)*Math.sin(t/.17*Math.PI/2);
    else if(open){const u=Math.abs(start)<3?(t-.17)/.83:t,from=Math.abs(start)<3?overshoot:start;v=end+(from-end)*(1-u)**3}
    else if(t<.78)v=start+(overshoot-start)*(t/.78)**1.55;
    else v=overshoot*(1-(t-.78)/.22)**2;
    position(v);if(t<1)frame=requestAnimationFrame(step);else finish()
  }frame=requestAnimationFrame(step)
}
doors.forEach(d=>d.onclick=()=>toggle(!open));
const sheet=byId('sheet'),form=byId('order');let chosen='',photoURL='';
document.querySelectorAll('[data-book]').forEach(button=>button.onclick=()=>{
  if (chosen !== button.dataset.book) {
    form.dataset.step = 'gift';
    setQuantity(1);
    if (chosen) {
      byId('photo').value = '';
      selectGiftPhoto();
    }
  }
  chosen=button.dataset.book;byId('title').textContent=translate(chosen);byId('sample').src=button.dataset.img;
  updateCheckout();audio.pause();sheet.showModal();sheet.querySelector('.spread').scrollTop=0
});
byId('back').onclick=()=>sheet.close();byId('reviewClose').onclick=()=>byId('review').close();
function isHongKongDestination() {
  const region = byId('country').value.toLowerCase().replace(/[\s.-]/g, '');
  return ['hk','hkg','hongkong','hongkongchina','hongkongsar','香港','香港特別行政區','中國香港','香港特别行政区','中国香港'].includes(region);
}

function updateAddressHint() {
  const isHongKong = isHongKongDestination();
  const address = byId('addr');
  const hint = byId('hkAddressHint');
  hint.hidden = !isHongKong;
  address.placeholder = isHongKong ? hint.textContent : translate('Street address, P.O. box, or building name');
  if (isHongKong) address.setAttribute('aria-describedby', hint.id);
  else address.removeAttribute('aria-describedby');
}
byId('country').addEventListener('input', updateAddressHint);
byId('country').addEventListener('change', updateAddressHint);
const addressFields = ['recipient','lastName','phone','country','addr','city','postcode','region','unit','line3'];
const savedAddressKey = 'ymi-gift-demo-address';
let catalog;
let currencyTouched = false;
let quoteKey = '';
let quoteTimer;
let quoteRequest;
let giftQuote;
let quoteMessage = '';
let catalogFailed = false;
let startingPayment = false;
let currentAttempt;
let activeCode = '', codeMessage = '', applyingCode = false;
const cleanupPickers = [
  bindGiftPicker({root:byId('languagePicker'),trigger:byId('langSwitch'),list:byId('languageList'),
    options:() => languageOptions, current:() => language, choose:o => selectLanguage(o.value)}),
  bindGiftPicker({root:byId('bookPicker'),trigger:byId('bookLanguage'),list:byId('bookList'),
    options:() => languageOptions,current:() => bookLanguage,choose:option => {
      bookLanguage = option.value;
      byId('bookLanguageName').textContent = option.label;
      updateCheckout();
    }}),
  bindGiftPicker({root:byId('countryPicker'),trigger:byId('country'),arrow:byId('countryArrow'),list:byId('countryList'),
    options:() => Array.from(byId('countryOptions').options,o => ({value:o.value,label:o.label,region:o.dataset.region})),
    current:() => Array.from(byId('countryOptions').options).find(o => o.dataset.region === giftCountryCode())?.value,
    choose:o => {byId('country').value=o.label;byId('country').dispatchEvent(new Event('change',{bubbles:true}));},
    emptyText:() => translate('No matching destinations.')}),
  bindGiftPicker({root:byId('currencyPicker'),trigger:byId('currencyTrigger'),list:byId('currencyList'),
    options:() => Array.from(byId('currency').options,o => ({value:o.value,label:o.value,region:resolveCurrencyRegionOption(null,o.value).region})),
    current:() => byId('currency').value,
    choose:o => {byId('currency').value=o.value;byId('currency').dispatchEvent(new Event('change',{bubbles:true}));},
    emptyText:() => ''})
];

function quoteInput() {
  if (!catalog || !chosen || !form.edition.value) return null;
  const input = {
    story: document.querySelector('[data-book="' + chosen + '"]').dataset.story,
    edition: form.edition.value, bookLanguage, quantity, currency: byId('currency').value,
  };
  if (activeCode) input.discountCode = activeCode;
  if (input.edition === 'PDF') return input;
  if (form.dataset.step !== 'shipping') return null;
  const country = giftCountryCode();
  const city = byId('city').value.trim(), zip = byId('postcode').value.trim();
  if (!country || !city || !zip) return null;
  input.destination = { country, city, zip };
  return input;
}
function giftCountryCode() {
  const countryText = byId('country').value.trim().toLowerCase();
  const option = Array.from(byId('countryOptions').options).find(item =>
    [item.value, item.label, item.dataset.region].some(value => value.toLowerCase() === countryText));
  return isHongKongDestination() ? 'HK' : option?.dataset.region;
}

function refreshQuote() {
  const input = quoteInput();
  const key = input ? JSON.stringify(input) : '';
  if (key === quoteKey) return;
  clearTimeout(quoteTimer);
  quoteRequest?.abort();
  quoteKey = key;
  giftQuote = null;
  quoteMessage = '';
  if (!input) return;
  const controller = new AbortController();
  quoteRequest = controller;
  quoteTimer = setTimeout(async () => {
    try {
      const response = await fetch('/api/christmas-gift/quote', { method: 'POST',
        headers: {'Content-Type':'application/json'}, body: key, signal: controller.signal });
      const result = await response.json();
      if (controller.signal.aborted) return;
      if (response.ok) giftQuote = result;
      else if (result.error === 'voucher_unavailable') quoteMessage = 'This code is invalid or disabled.';
      else quoteMessage = result.error === 'unavailable_destination'
        ? 'Delivery is unavailable for this destination.' : 'Could not load the price.';
    } catch {
      if (controller.signal.aborted) return;
      quoteMessage = 'Could not load the price.';
    }
    updateCheckout();
  }, 300);
}

async function loadCatalog() {
  const response = await fetch('/api/christmas-gift/catalog', {cache:'no-store'});
  if (!response.ok) throw new Error('Catalog unavailable');
  const result = await response.json();
  if (disposed) return;
  catalog = result;
  catalogFailed = false;
  const select = byId('currency');
  if (!currencyTouched) {
    let preferred = null;
    try {
      if (localStorage.getItem('ymi_currency_user_selected') === '1') preferred = localStorage.getItem('ymi_currency');
    } catch {}
    select.value = preferred && Object.hasOwn(catalog.prices, preferred) ? preferred : catalog.defaultCurrency;
  }
  select.disabled = false;
  updateCheckout();
}

function displayAmount(minor) {
  const currency = byId('currency').value;
  const divisor = catalog.prices[currency].unitsPerMajor;
  return new Intl.NumberFormat(language, {style:'currency', currency}).format(minor / divisor);
}

function syncFlag(id, region) {
  const image = byId(id);
  image.hidden = !region;
  if (region) {
    const path = '/flags/' + region.toLowerCase() + '.svg';
    if (image.getAttribute('src') !== path) image.src = path;
  }
}

function shippingDisplay(digital, method) {
  if (digital) return displayAmount(0);
  if (method) return displayAmount(method.shippingDueNow);
  if (['HK','CN'].includes(giftCountryCode())) return displayAmount(0) + ' · ' + translate('Pay the carrier on delivery');
  if (quoteMessage) return translate(quoteMessage);
  return translate(quoteKey ? 'Calculating…' : 'Enter a destination, city and postal code.');
}

function updateTotals() {
  const selected = form.querySelector('input[name="edition"]:checked');
  const prices = catalog?.prices[byId('currency').value];
  const pending = translate('Calculated at checkout');
  if (!prices || !selected) {
    for (const id of ['subtotal','shipPrice','orderTotal','shippingEstimate']) byId(id).textContent = pending;
    return;
  }
  const unit = prices[selected.value];
  const subtotal = unit * quantity;
  const digital = selected.value === 'PDF';
  const method = giftQuote?.methods?.find(item => item.code === form.elements.shippingService.value);
  byId('subtotal').textContent = quantity > 1 ? displayAmount(unit) + ' × ' + quantity + ' = ' + displayAmount(subtotal) : displayAmount(subtotal);
  const freight = shippingDisplay(digital, method);
  byId('shippingEstimate').textContent = freight;
  byId('shipPrice').textContent = freight;
  const total = method?.total ?? giftQuote?.total;
  byId('voucherSaving').hidden = !giftQuote?.voucher;
  if (giftQuote?.voucher) byId('voucherDiscount').textContent = '−' + displayAmount(subtotal + (method?.shippingDueNow ?? 0) - total);
  byId('orderTotal').textContent = total == null ? pending : displayAmount(total);
}
const checkoutTools = document.querySelector('.checkout-tools');
function updateCheckout() {
  const edition = form.edition.value;
  const physical = edition === 'Softcover';
  byId('currencyName').textContent = byId('currency').value;
  byId('currencyTrigger').disabled = !catalog || applyingCode;
  byId('giftCode').disabled = Boolean(activeCode) || applyingCode;
  byId('removeGiftCode').disabled = applyingCode;
  byId('removeGiftCode').hidden = !byId('giftCode').value.trim();
  byId('applyGiftCode').hidden = Boolean(activeCode);
  byId('applyGiftCode').disabled = applyingCode || !byId('giftCode').value.trim();
  byId('giftCodeStatus').textContent = translate(codeMessage || (byId('giftCode').value.trim() && byId('currency').value !== 'USD' ? 'A valid test code switches checkout to USD.' : ''));

  const deliveryNote = translate(physical
    ? 'We’ll email your PDF and song together. You’ll have 48 hours to request changes before printing.'
    : 'We’ll email your finished PDF and song together. This edition does not include a revision period.');
  byId('deliveryNote').textContent = deliveryNote;

  syncFlag('countryFlag', giftCountryCode());
  syncFlag('currencyFlag', resolveCurrencyRegionOption(null, byId('currency').value).region);
  const toolsSlot = byId(edition === 'PDF' || byId('review').open ? 'reviewTools' : 'shippingTools');
  if (checkoutTools.parentElement !== toolsSlot) toolsSlot.append(checkoutTools);
  const shipping = physical && form.dataset.step === 'shipping';
  byId('country').setCustomValidity(shipping && byId('country').value.trim() && !giftCountryCode()
    ? 'Select a listed destination.' : '');
  byId('giftStep').hidden = shipping;
  byId('shippingStep').hidden = !shipping;
  byId('ship').disabled = !shipping;
  byId('ship').hidden = !shipping;
  byId('giftCheckout').hidden = !edition;
  byId('personal').hidden = !edition;
  byId('continueGift').hidden = !edition;
  byId('continueGift').textContent = translate(physical ? 'Continue to shipping' : 'Review my order');
  byId('shipMarker').hidden = edition === 'PDF';
  byId('giftMarker').setAttribute('aria-current', shipping ? 'false' : 'step');
  byId('shipMarker').setAttribute('aria-current', shipping ? 'step' : 'false');
  byId('methodRow').hidden = !physical;
  refreshQuote();
  const prices = catalog?.prices[byId('currency').value];
  const country = physical && giftCountryCode();
  const terms = country === 'CN' ? 'Ships from Hong Kong. Pay shipping to the carrier on delivery.'
    : country === 'HK' ? 'Pay shipping to the carrier on delivery.'
    : country ? 'Prepaid shipping with Dealer Send.' : 'Select a destination to see delivery terms.';
  byId('giftDeliveryTerms').textContent = translate(terms);
  const services = giftQuote?.methods ?? [];
  const serviceCode = services.some(item => item.code === form.elements.shippingService.value)
    ? form.elements.shippingService.value : giftQuote?.defaultMethod;
  byId('prepaidMethods').hidden = !services.length;
  for (const radio of form.querySelectorAll('[name="shippingService"]')) {
    const option = services.find(item => item.code === radio.value);
    radio.disabled = !option;
    radio.parentElement.hidden = !option;
    if (option) {
      radio.checked = option.code === serviceCode;
      radio.parentElement.querySelector('output').textContent = displayAmount(option.shippingDueNow);
    }
  }
  byId('selectedMethod').textContent = serviceCode
    ? translate(serviceCode === 'standard' ? 'Standard' : 'Speedy') + ' · Dealer Send' : translate(terms);
  byId('shippingStep').querySelector('[type="submit"]').disabled = Boolean(quoteKey && !giftQuote);
  byId('pay').disabled = applyingCode || Boolean(byId('giftCode').value.trim() && !activeCode) || !catalog?.checkoutEnabled || !giftQuote || startingPayment;
  byId('closedCheckout').hidden = Boolean(catalog?.checkoutEnabled);
  const priceMessage = catalogFailed ? 'Could not load the price.'
    : quoteMessage || (quoteKey && !giftQuote ? 'Calculating…' : '');
  for (const status of document.querySelectorAll('[data-quote-status]')) status.textContent = translate(priceMessage);
  for (const retry of document.querySelectorAll('[data-retry-price]')) retry.hidden = priceMessage !== 'Could not load the price.';
  if (prices) {
    for (const radio of form.querySelectorAll('input[name="edition"]')) {
      radio.closest('label').querySelector('data').textContent = displayAmount(prices[radio.value]);
    }
  }
  updateTotals();
}

for (const button of document.querySelectorAll('.address-toggles button')) {
  button.onclick = () => {
    const panel = byId(button.getAttribute('aria-controls'));
    panel.hidden = !panel.hidden;
    button.setAttribute('aria-expanded',String(!panel.hidden));
  };
}
let errorField;
const fieldError = document.createElement('p');
fieldError.id = 'fieldError';
fieldError.setAttribute('role','alert');

function validationMessage(field) {
  const validity = field.validity;
  if (validity.valid) return '';
  if (field.id === 'ideas') return translate('Please use up to 150 words.');
  if (field.id === 'country' && validity.customError) return translate('Select a listed destination.');
  if (validity.badInput || validity.rangeUnderflow || validity.stepMismatch) return translate('Enter a whole number of 0 or more.');
  if ((validity.typeMismatch || validity.patternMismatch) && field.type === 'email') return translate('Enter a valid email address.');
  if (field.type === 'file') return translate(field.files.length ? photoMessage : 'Please choose a photo.');
  if (field.id === 'photoConsent') return translate('Confirm permission to use this photo.');
  if (field.name === 'styleChoice') return translate('Choose a song style.');
  if (field.name === 'edition') return translate('Choose a book edition.');
  return translate('Please fill in this field.');
}
function clearFieldError() {
  if (!errorField) return;
  errorField.removeAttribute('aria-invalid');
  const ids = (errorField.getAttribute('aria-describedby') || '').split(' ').filter(id => id && id !== fieldError.id);
  if (ids.length) errorField.setAttribute('aria-describedby',ids.join(' '));
  else errorField.removeAttribute('aria-describedby');
  fieldError.remove();
  errorField = null;
}
function readAddress() {
  const v = id => byId(id).value.trim();
  return {firstName:v('recipient'),lastName:v('lastName'),phone:v('phone'),country:giftCountryCode(),
    addressLine1:v('addr'),addressLine2:v('unit'),addressLine3:v('line3'),city:v('city'),zip:v('postcode'),region:v('region'),
    company:v('company'),recipientEmail:v('recipientEmail'),vatNumber:v('vat'),eoriNumber:v('eori'),iossNumber:v('ioss')};
}
function validateStep() {
  clearFieldError();
  const step = byId(form.dataset.step === 'shipping' ? 'shippingStep' : 'giftStep');
  let addressError;
  const issue = step.id === 'shippingStep' && recipientAddressIssue(readAddress());
  if (issue) {
    const fields = {name:'lastName',firstName:'recipient',addressLine1:'addr',addressLine2:'unit',addressLine3:'line3',zip:'postcode',vatNumber:'vat',eoriNumber:'eori',iossNumber:'ioss'};
    addressError = byId(fields[issue] || issue);
  }
  const field = [...step.querySelectorAll('input,select,textarea')].find(el => el.willValidate && !el.validity.valid) || addressError;
  if (!field) return true;
  const collapsed = field.closest('#customsExtra[hidden]');
  if (collapsed) document.querySelector('[aria-controls="customsExtra"]').click();
  errorField = field;
  field.setAttribute('aria-invalid','true');
  field.setAttribute('aria-describedby',[field.getAttribute('aria-describedby'),fieldError.id].filter(Boolean).join(' '));
  const anchor = field.type === 'radio' ? field.closest('fieldset') : field.closest('label');
  (anchor || field.closest('.gift-picker') || field).after(fieldError);
  fieldError.textContent = validationMessage(field) || translate(issue === 'name' ? 'Use up to 35 characters for the full name.' : issue === 'phone' ? 'Enter a valid phone number.' : 'Check this field.');
  field.focus();
  return false;
}
function refreshFieldError() {
  if (!errorField) return;
  if (errorField.validity.valid || errorField.closest('[hidden]')) clearFieldError();
  else fieldError.textContent = validationMessage(errorField);
}
form.addEventListener('input',refreshFieldError);
form.addEventListener('change',refreshFieldError);
form.addEventListener('change', updateCheckout);
byId('currency').addEventListener('change', event => {
  if (activeCode && event.target.value !== 'USD') {
    activeCode = ''; byId('giftCode').value=''; codeMessage = 'Code removed after changing currency.';
  }
  currencyTouched = true;
  try {
    localStorage.setItem('ymi_currency', event.target.value);
    localStorage.setItem('ymi_currency_user_selected','1');
  } catch {}
  updateCheckout();
});
byId('giftCode').oninput = () => {codeMessage='';updateCheckout();};
byId('giftCode').onkeydown = e => {if(e.key === 'Enter') {e.preventDefault();byId('applyGiftCode').click();}};
byId('removeGiftCode').onclick = () => {
  activeCode=''; codeMessage=''; byId('giftCode').value=''; updateCheckout();
};
byId('applyGiftCode').onclick = async () => {
  const selection = quoteInput(), code = byId('giftCode').value.trim();
  if (!selection || !code || applyingCode) return;
  applyingCode = true; codeMessage='Checking code…'; updateCheckout();
  try {
    const r = await fetch('/api/christmas-gift/quote',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({...selection,currency:'USD',discountCode:code})});
    const q = await r.json();
    if(disposed) return;
    if (!r.ok || q.voucher !== 'gift-order-usd-one') {
      codeMessage = q.error === 'voucher_unavailable' ? 'This code is invalid or disabled.' : 'Could not load the price.';
      return;
    }
    activeCode = code; currencyTouched = true; byId('currency').value = 'USD';
    codeMessage = 'Applied. Your order will be charged in USD.';
  } catch {codeMessage='Could not load the price.';}
  finally {applyingCode=false;if(!disposed) updateCheckout();}
};
for (const id of ['country','city','postcode','region','addr']) byId(id).addEventListener('input', updateCheckout);
for (const retry of document.querySelectorAll('[data-retry-price]')) retry.onclick = () => {
  if (catalogFailed) { requestCatalog(); return; }
  quoteKey = '';
  updateCheckout();
};
byId('remember').onchange = () => {
  if (!byId('remember').checked) { try {sessionStorage.removeItem(savedAddressKey)} catch {} }
};
function rememberAddress() {
  if (form.edition.value !== 'Softcover' || !byId('remember').checked) return;
  const values = Object.fromEntries(addressFields.map(id=>[id,byId(id).value]));
  try {sessionStorage.setItem(savedAddressKey, JSON.stringify(values))} catch {}
}
function restoreAddress() {
  try {
    const stored = JSON.parse(sessionStorage.getItem(savedAddressKey));
    if (!stored) return;
    for (const key of addressFields) if (typeof stored[key] === 'string') byId(key).value = stored[key];
    byId('remember').checked = true;
    if (byId('unit').value || byId('line3').value) document.querySelector('[aria-controls="addressExtra"]').click();
  } catch {}
}
restoreAddress();
let photoMessage = '';
let photoRun = 0;
let checkedPhoto;
let savedFace;
let photoCanRetry = false;
function renderGiftPhoto() {
  byId('photoStatus').textContent = translate(photoMessage);
  byId('retryPhoto').hidden = !photoCanRetry;
}
async function selectGiftPhoto() {
  const run = ++photoRun;
  checkedPhoto = null;
  savedFace = null;
  const input = byId('photo');
  const file = input.files[0];
  preparation?.dispose();
  byId('photoConsent').checked = false;
  if (photoURL) URL.revokeObjectURL(photoURL);
  photoURL = '';
  byId('thumb').hidden = true;
  photoCanRetry = false;
  photoMessage = file ? 'Checking your photo…' : '';
  input.setCustomValidity(photoMessage);
  renderGiftPhoto();
  if (!file) return;
  const receipt = await preparation?.select({ scope: chosen, surface: 'form', source: { kind:'file', file } });
  if (run !== photoRun) return;
  if (receipt && preparation.isCurrent(receipt)) {
    checkedPhoto = receipt;
    photoURL = URL.createObjectURL(receipt.file);
    byId('thumb').src = photoURL;
    byId('thumb').hidden = false;
    input.setCustomValidity('');
    photoMessage = 'Photo checked.';
  } else {
    const state = preparation?.snapshot();
    photoCanRetry = !state || state.status !== 'failed' || state.reason === 'technical';
    photoMessage = photoCanRetry ? 'Could not check this photo. Please retry.'
      : 'Choose a clear photo with one fully visible face.';
    input.setCustomValidity(photoMessage);
  }
  renderGiftPhoto();
  refreshFieldError();
}
byId('photo').onchange = selectGiftPhoto;
byId('retryPhoto').onclick = selectGiftPhoto;
function updateCount(){
 const input=byId('ideas'),text=input.value.trim();
 const n=/[\p{Script=Han}]/u.test(text)?Array.from(new Intl.Segmenter('zh-Hant',{granularity:'word'}).segment(text)).filter(part=>part.isWordLike).length:text.split(/\s+/).filter(Boolean).length;
 byId('count').textContent=n+' / 150 '+translate('words');
 input.setCustomValidity(n>150?translate('Please use up to 150 words.'):'');
}
byId('ideas').oninput=updateCount;
function showStep(step) {
  clearFieldError();
  form.dataset.step = step;
  updateCheckout();
  form.scrollTop = 0;
  const focusTarget = step === 'shipping' ? byId('shippingHeading') : byId('title');
  focusTarget.focus({preventScroll:true});
}
let quantity = 1;
function setQuantity(value) {
  quantity = Math.max(1, Math.min(MAX_CART_ITEM_QUANTITY, value));
  byId('quantity').value = String(quantity);
  byId('fewer').disabled = quantity === 1;
  byId('moreCopies').disabled = quantity === MAX_CART_ITEM_QUANTITY;
  updateCheckout();
}
byId('fewer').onclick = () => setQuantity(quantity - 1);
byId('moreCopies').onclick = () => setQuantity(quantity + 1);
byId('previousGift').onclick = () => showStep('gift');
form.onsubmit=e=>{e.preventDefault();if (!validateStep()) return;const edition=form.edition.value;
  if (edition === 'Softcover' && form.dataset.step !== 'shipping') {
    showStep('shipping');
    return;
  }
  if (edition === 'Softcover' && !giftQuote) return;
  const summary=byId('summary');summary.replaceChildren();
  for(const [label,value] of [['Edition',edition],['Book language',giftLanguage(bookLanguage).label],['Name',byId('kid').value],['Song style',form.elements.styleChoice.value],['Song ideas',byId('ideas').value],['Email',byId('email').value],['Phone number',edition==='Softcover'?byId('phone').value.trim():''],['Shipping',edition==='Softcover'?['recipient','lastName','company','addr','unit','line3','city','region','postcode','country'].map(id=>byId(id).value.trim()).filter(Boolean).join(', '):'']]){
    if(!value)continue;const term=document.createElement('dt'),detail=document.createElement('dd');term.textContent=translate(label);detail.textContent=['Story','Edition','Song style'].includes(label)?translate(value):value;summary.append(term,detail)
  }
  const extras = edition === 'Softcover' ? [['Recipient email (optional)',byId('recipientEmail').value],['VAT number',byId('vat').value],['EORI number',byId('eori').value],['IOSS number',byId('ioss').value]] : [];

  for (const [key,value] of extras) {
    if (!value) continue;
    const dt=document.createElement('dt'),dd=document.createElement('dd');
    dt.textContent=translate(key); dd.textContent=value; summary.append(dt,dd);
  }
  rememberAddress();
  byId('reviewTitle').textContent = translate(chosen);
  byId('reviewCover').src = byId('sample').src;
  byId('proofName').textContent=byId('kid').value;byId('reviewPhoto').src=photoURL;byId('review').showModal();
  updateCheckout();
  byId('review').querySelector('.review-body').scrollTop = 0;
};
byId('edit').onclick=()=>byId('review').close();
const review = byId('review');
review.addEventListener('close', updateCheckout);
review.addEventListener('cancel', event => { if (startingPayment) event.preventDefault(); });
byId('pay').onclick = async () => {
  const selection = quoteInput();
  const receipt = checkedPhoto;
  if (startingPayment || !catalog?.checkoutEnabled || !giftQuote || !selection ||
      !receipt || !preparation.isCurrent(receipt) || !byId('photoConsent').checked) return;
  const method = giftQuote.shippingMode === 'prepaid' ? form.elements.shippingService.value : null;
  const expectedTotalMinor = method ? giftQuote.methods.find(option => option.code === method)?.total : giftQuote.total;
  const value = id => byId(id).value.trim();
  const address = selection.edition === 'Softcover' ? readAddress() : {};
  const details = { selection, method, expectedTotalMinor, address, child:value('kid'),
    songStyle:form.elements.styleChoice.value, songIdeas:value('ideas'), email:value('email'), consentVersion:'gift-photo-v1' };
  startingPayment = true;
  review.inert = true;
  review.setAttribute('aria-busy','true');
  byId('paymentStatus').textContent = translate('Opening checkout…');
  try {
    if (!savedFace) {
      const { uploadUserAsset } = await import('@/services/assets');
      const asset = await uploadUserAsset(receipt.file,'face_image','face',undefined,{skipFacePreparation:true});
      if (disposed || !preparation.isCurrent(receipt)) return;
      savedFace = asset.asset_id;
    }
    const key = JSON.stringify([savedFace, details]);
    if (currentAttempt?.key !== key) currentAttempt = { key, id:crypto.randomUUID() };
    const response = await fetch('/api/christmas-gift/checkout', {method:'POST', headers:{'Content-Type':'application/json'},
      body:JSON.stringify({...details, faceAssetId:savedFace, attemptId:currentAttempt.id})});
    const result = await response.json();
    if (disposed) return;
    if (result.error === 'voucher_unavailable') {
      byId('paymentStatus').textContent = translate('This code is invalid or disabled.');
      quoteKey = '';
      return;
    }
    if (result.error === 'quote_changed') {
      quoteKey = '';
      byId('paymentStatus').textContent = translate('The price changed. Review your total and try again.');
      return;
    }
    if (response.status === 400) {
      const shipping = result.error === 'missing_address';
      const ids = {name:'lastName',firstName:'recipient',addressLine1:'addr',addressLine2:'unit',addressLine3:'line3',zip:'postcode',child:'kid',songIdeas:'ideas',songStyle:'',consent:'photoConsent'};
      const target = result.field === 'songStyle' ? form.querySelector('[name=styleChoice]') : byId(ids[result.field] ?? result.field);
      if (target && form.contains(target)) {
        review.close();showStep(shipping ? 'shipping' : 'gift');
        const panel = target.closest('#customsExtra[hidden],#addressExtra[hidden]');
        if (panel) form.querySelector('[aria-controls="'+panel.id+'"]').click();
        errorField=target; target.setAttribute('aria-invalid','true');
        (target.closest('label,.gift-picker') || target).after(fieldError);
        fieldError.textContent = translate('Check this field.');target.focus();
      } else byId('paymentStatus').textContent = translate(shipping ? 'Check the shipping details before continuing.' : 'Check the gift details before continuing.');
      return;
    }
    if (result.error === 'gift_photo_unavailable') {
      savedFace = null; currentAttempt = null;
      byId('paymentStatus').textContent = translate('Please choose your photo again.');
      return;
    }
    if (!response.ok || !result.url) throw new Error('checkout');
    location.assign(result.url);
  } catch {
    if (!disposed) byId('paymentStatus').textContent = translate('Could not open checkout. Please try again.');
  } finally {
    startingPayment = false;
    review.inert = false;
    review.removeAttribute('aria-busy');
    if (!disposed) updateCheckout();
  }
};
// Draw the folded tissue, fir sprigs and berries into the tray base, below every object.
function drawLining(){
 const canvas=document.querySelector('.lining'),w=canvas.clientWidth,h=canvas.clientHeight,scale=Math.min(devicePixelRatio,2);
 canvas.width=w*scale;canvas.height=h*scale;const c=canvas.getContext('2d');c.scale(scale,scale);
 let seed=192;const rand=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296);
 function line(x,y,X,Y,color,width=1){c.beginPath();c.strokeStyle=color;c.lineWidth=width;c.moveTo(x,y);c.lineTo(X,Y);c.stroke()}
 for(let i=0;i<7;i++){const x=w*(i-1)/5,y=h*(.6+rand()*.18);const g=c.createLinearGradient(x,y,x+w*.13,h);g.addColorStop(0,'#fdf3d410');g.addColorStop(.47,'#fff9e7bb');g.addColorStop(.49,'#bfa57d60');g.addColorStop(1,'#f8ecd180');c.fillStyle=g;c.beginPath();c.moveTo(x-w*.11,h);c.lineTo(x,y);c.lineTo(x+w*.35,h*.5);c.lineTo(x+w*.2,h);c.fill()}
 for(let y=25;y<h;y+=42)for(let x=16+(Math.round(y/42)%2)*22;x<w;x+=54){for(let j=0;j<3;j++){const a=j*Math.PI/3;line(x-3*Math.cos(a),y-3*Math.sin(a),x+3*Math.cos(a),y+3*Math.sin(a),'#a8874960')}}
 for(const side of [0,1]){c.save();c.translate(side?w*.89:w*.09,h*.97);c.scale(side?-1:1,-1);const u=Math.min(w*.0015,h*.0016) * (w <= 650 && h > w ? .73 : 1);c.scale(u,u);
 for(let j=0;j<28;j++){const t=j/27,x=t*180,y=8+18*Math.sin(t*3.14),a=.55+rand()*1.35,L=38+rand()*54;line(x,y,x+L*Math.cos(a),y+L*Math.sin(a),'#5d6744',2);for(let k=3;k<L;k+=2.5)for(const dir of [-1,1]){const xx=x+k*Math.cos(a),yy=y+k*Math.sin(a),len=(1-k/L)*17+3;line(xx,yy,xx+len*Math.cos(a+dir*.65),yy+len*Math.sin(a+dir*.65),rand()>.5?'#456448':'#788258')}
 if(j%4===0)for(let b=0;b<3;b++){const xx=x+rand()*14,yy=y+rand()*12,r=3+rand()*3,g=c.createRadialGradient(xx-2,yy+2,0,xx,yy,r);g.addColorStop(0,'#ecac85');g.addColorStop(.35,'#af4639');g.addColorStop(1,'#702d25');c.fillStyle=g;c.beginPath();c.arc(xx,yy,r,0,Math.PI*2);c.fill()}}
 c.restore()}
 for(const [fx,k] of [[.145,.72],[.19,1],[.845,.82]]) drawFir(c,w*fx,h*.89,Math.min(h*.15,w*.15)*k);

}
const liningObserver = new ResizeObserver(drawLining);
liningObserver.observe(document.querySelector('.lining'));

function drawFir(c,x,y,size){
 c.save();c.translate(x,y);c.scale(size,size);
 c.fillStyle='#815338';c.fillRect(-.042,-.18,.084,.18);
 for(let i=0;i<4;i++){
  const tip=-.99+i*.15,base=tip+.44,half=.14+i*.057;
  c.beginPath();c.moveTo(0,tip);c.quadraticCurveTo(half*.45,base-.12,half,base);
  c.quadraticCurveTo(0,base-.055,-half,base);c.quadraticCurveTo(-half*.45,base-.12,0,tip);
  c.fillStyle=['#456c50','#376249','#315641','#284c3a'][i];c.fill();c.strokeStyle='#c6b17d';c.lineWidth=.008;c.stroke();
  c.beginPath();c.moveTo(-half*.74,base-.095);c.quadraticCurveTo(0,base+.02,half*.75,base-.09);c.strokeStyle='#e0c488';c.stroke();
  for(const side of [-1,1]){c.beginPath();c.fillStyle=side===1?'#e19a56':'#c35b4a';c.arc(side*half*.53,base-.09+(side===1?.02:0),.021,0,2*Math.PI);c.fill()}
 }
 c.beginPath();for(let j=0;j<10;j++){let a=j*Math.PI/5-Math.PI/2,r=j%2?.032:.075;let px=Math.cos(a)*r,py=-1+Math.sin(a)*r;j?c.lineTo(px,py):c.moveTo(px,py)}c.closePath();c.fillStyle='#e8bd6b';c.fill();c.restore()
}

function socialPrompt(){
 const active=document.querySelector('.social a:focus-visible')||document.querySelector('.social a:hover');
 byId('follow').textContent=translate(active?'Visit our '+active.getAttribute('aria-label'):'Follow our story');
}
document.querySelectorAll('.social a').forEach(link=>{
 for(const event of ['pointerenter','pointerleave','focus','blur'])link.addEventListener(event,()=>requestAnimationFrame(socialPrompt))
});

initLanguages();

byId('currency').disabled = true;
function requestCatalog() {
  loadCatalog().catch(() => { if (!disposed) { catalogFailed = true; updateCheckout(); } });
}
requestCatalog();

const resumeId = new URL(location.href).searchParams.get('resume');
if (resumeId) {
  const dialog = byId('resumeGift'), pay = byId('resumePay'), status = byId('resumeReference');
  const endpoint = '/api/christmas-gift/resume?order=' + encodeURIComponent(resumeId);
  dialog.showModal();
  status.textContent=translate('Loading your gift order…');
  byId('resumeDismiss').onclick=byId('resumeClose').onclick=()=>dialog.close();
  dialog.onclose=()=>{
    const url=new URL(location.href);url.searchParams.delete('resume');history.replaceState(history.state,'',url);
  };
  fetch(endpoint,{cache:'no-store'}).then(async r=>{
    if(!r.ok) throw new Error();
    const data=await r.json();
    if(disposed) return;
    const money=value=>new Intl.NumberFormat(language,{style:'currency',currency:data.currency}).format(value);
    status.textContent=data.reference;
    const summary=byId('resumeSummary');
    for(const [label,value] of [['Story',(data.story==='Christmasboy_story'?'Boy and the Christmas Lantern':'Girl and the Christmas Aurora')],['Edition',data.edition],['Quantity',data.quantity],['Subtotal',money(data.subtotal)],['Shipping fee',data.collect ? money(data.shipping) + ' · ' + translate('Pay the carrier on delivery') : money(data.shipping)],...(data.discount ? [['Discount','−'+money(data.discount)]] : []),['Total due now',money(data.total)]]) {
      const row=document.createElement('div'), term=document.createElement('dt'), detail=document.createElement('dd');
      term.textContent=translate(label);detail.textContent=translate(String(value));
      if (label==='Subtotal' || label==='Total due now' || (label==='Shipping fee' && !data.collect)) detail.className='amount';
      row.append(term,detail);summary.append(row);
    }
    pay.disabled=false;
  }).catch(()=>{if(!disposed) status.textContent=translate('This unpaid gift order could not be opened.');});
  pay.onclick=async()=>{
    pay.disabled=true;
    try {
      const r=await fetch(endpoint,{method:'POST'});if(!r.ok) throw new Error();
      const result=await r.json();if(!disposed) location.assign(result.url);
    } catch {status.textContent=translate('Could not open checkout. Please try again.');pay.disabled=false;}
  };
}

  return () => {
    disposed = true;
    cleanupPickers.forEach(cleanup => cleanup());
    ++photoRun;
    preparation.dispose();
    clearTimeout(quoteTimer);
    quoteRequest?.abort();
    cancelAnimationFrame(frame);
    clothObserver.disconnect();
    liningObserver.disconnect();
    audio.onpause = null;
    audio.pause();
    if (photoURL) URL.revokeObjectURL(photoURL);
    document.documentElement.lang = previousLanguage;
  };
}
