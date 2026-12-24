import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

// Exercise the real render branches. Only CSS and Next's image transport are replaced.
const { outputFiles } = await build({
  stdin: { contents: `
    export { hasPreviewArtwork } from '@/lib/creation-cover'
    export { default as OrderCoverImage } from '@/components/OrderCoverImage'
    export { BookCardCover } from '@/components/BookCardCover'
    export { PreviewThumbnail } from '@/components/admin/analytics/PreviewComparison'
    export { OrdersList } from './app/orders/OrdersList'
    export { CheckoutItemsSection } from './app/checkout/CheckoutItemsSection'
    export { CartItemsList } from './app/cart/CartItemsList'
    export { PurchasedBooksGrid } from './app/my-books/PurchasedBooksGrid'
  `, resolveDir: process.cwd() },
  bundle: true, jsx: 'automatic', platform: 'node', format: 'cjs', write: false, packages: 'external',
  plugins: [{ name:'fixture', setup(b) {
    b.onResolve({filter:/^(next\/image)$|\.css$/}, ({path}) => ({path,namespace:'fixture'}))
    b.onLoad({filter:/.*/,namespace:'fixture'}, ({path}) => path === 'next/image'
      ? { loader:'jsx', resolveDir:process.cwd(), contents:'export default ({alt,src}) => <img alt={alt} src={src} />' }
      : { contents:'export default {}' })
  }}],
})
const mod = { exports:{} }
new Function('require','module','exports',outputFiles[0].text)(createRequire(import.meta.url),mod,mod.exports)
const { hasPreviewArtwork, OrderCoverImage, BookCardCover, PreviewThumbnail, OrdersList, CheckoutItemsSection, CartItemsList, PurchasedBooksGrid } = mod.exports
const src = '/fixture.webp'
const t = key => key
function count(component, props) {
  const html = renderToStaticMarkup(h(component,props))
  return (html.match(/data-creation-cover=/g) || []).length
}

// CSS removes a slot's clipping only while it directly wraps a personalized
// frame, optionally inside one more slot (Cart and stacked Orders).
function slotCounts(component, props) {
  const html = renderToStaticMarkup(h(component, props))
  const paths = html.matchAll(/((?:<(?:span|div) [^>]*data-cover-slot=""[^>]*>)+)<span [^>]*data-creation-cover=""/g)
  return Array.from(paths, match => match[1].split('data-cover-slot').length - 1)
}

test('only generated artwork claims the thumbnail slots, never a placeholder or catalog image', () => {
  const props = { src, status: 'ready', alt: '', creationCover: true }
  assert.deepEqual(slotCounts(OrderCoverImage, props), [1])
  assert.deepEqual(slotCounts(OrderCoverImage, {...props, creationCover:false}), [])
  assert.deepEqual(slotCounts(OrderCoverImage, {...props, status:'pending'}), [])
  assert.deepEqual(slotCounts(PreviewThumbnail, {src}), [1])
  assert.deepEqual(slotCounts(PreviewThumbnail, {}), [])
})

test('known Preview only, independent of extension, no extra wrapping of catalog art or placeholders', () => {
  for (const url of [src,'/fixture.jpg','/fixture.png?test=1']) {
    for(const component of [OrderCoverImage,BookCardCover]) {
      assert.equal(count(component,{src:url,alt:''}),0)
      assert.equal(count(component,{src:url,alt:'',creationCover:true}),1)
      assert.equal(count(component,{src:null,alt:'',creationCover:true}),0)
    }
  }
  assert.equal(count(OrderCoverImage,{src,status:'pending',alt:'',creationCover:true}),0)
  assert.equal(count(PreviewThumbnail,{src}),1)
  assert.equal(count(PreviewThumbnail,{}),0)
})
test('the same asset in paid My Books respects the source, not the file name', () => {
  const props = { t, buildReaderHref:()=>'/reader', resolveCover:()=>src }
  for(const [id,snapshot,expected] of [['job',{},1],['job',{edition:'original'},0],['job',{source:'christmas-gift'},0],[null,{},0],[' ',{},0]]){
    assert.equal(hasPreviewArtwork(id,snapshot),!!expected)
    const items=[{creation_id:'c',template_id:'story',preview_job_id:id,customize_snapshot:snapshot}]
    assert.equal(count(PurchasedBooksGrid,{...props,items}),expected)
  }
})
test('paid Preview statuses sit once above the title and off the artwork, while catalog badges stay on the cover', () => {
  for (const [purchaseState, finalReady, badge] of [
    ['purchased', false, 'preparing'], ['purchased', true, 'ready'], ['refunded', true, 'refunded'],
  ]) {
    for (const personalized of [true, false]) {
      const items = [{creation_id:'c',template_id:'story',preview_job_id: 'job',purchaseState,finalReady,
        customize_snapshot:personalized ? {} : {edition:'original'}}]
      const html = renderToStaticMarkup(h(PurchasedBooksGrid,{t,items,buildReaderHref:()=>'/reader',resolveCover:()=>src}))
      const label = 'myBooks.' + badge + 'Badge'
      // The disabled refund action also uses refundedBadge, below the title.
      assert.equal(html.slice(0,html.indexOf('<h3')).split(label).length,2)
      assert.equal(html.split(label).length,purchaseState === 'refunded' ? 3 : 2)
      assert.ok(html.indexOf('glass-panel') > 0)
      assert.equal(html.indexOf(label) > html.indexOf('glass-panel'), personalized)
      assert.ok(html.indexOf(label) < html.indexOf('<h3'))
      if (purchaseState === 'refunded') assert.match(html, /disabled=""/)
    }
  }
})
test('mixed cart and checkout rows do not crop catalog art; gift card redemption retains the Preview', () => {
  const item={id:'i',creationId:'c',bookID:'story',personalization:{previewJobId:'job',bookType:'basic'},book:{coverUrl:src,title:'Story'},coverStatus:'ready',priceAtPurchase:40,quantity:1}
  const props={t,items:[item,{...item,id:'other',personalization:{bookType:'basic'}}],displayCurrency:'USD',selectedCurrency:'USD',
    selectedIds:[],dedicationChoices:{},remainingCartItems:[],resolveCoverUrl:()=>src,resolveCoverStatus:()=>'ready'}
  assert.equal(count(CartItemsList,props),1)
  assert.deepEqual(slotCounts(CartItemsList,props),[2])
  assert.deepEqual(slotCounts(CheckoutItemsSection,props),[1])
  assert.equal(count(CheckoutItemsSection,{...props,giftItemId:'i'}),1)
  assert.equal(count(CheckoutItemsSection,{...props,originalEdition:true}),0)
})
test('order stack decorates each generated cover once, excludes gift orders and pending images', () => {
  const line={cover_url:src,cover_status:'ready'}
  const order={...line,order_id:'o',item_count:3,order_status:'shipped',more_covers:[line,{...line,cover_status:'pending'}]}
  assert.equal(count(OrdersList,{orders:[order],t}),2)
  assert.deepEqual(slotCounts(OrdersList,{orders:[order],t}),[2,2])
  assert.equal(count(OrdersList,{orders:[{...order,gift_checkout:true}],t}),0)
})
