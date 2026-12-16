import assert from 'node:assert/strict'
import test from 'node:test'
import {customerRuntime, deferred} from './helpers/customer-event-harness.mjs'
import {readFileSync} from 'node:fs'
import {loadUi,uiNodes,uiText} from './helpers/preview-uiux-harness.mjs'

const globals={process:{env:{}}}
const packages=[{package_type:'basic',list_price_usd:49,sale_price_usd:39,row_version:1},{package_type:'supreme',list_price_usd:149,sale_price_usd:89,row_version:1}]
const row=()=>({template_id:'DB_only_story',name:'Live catalog name',description:'Live catalog description',cover_image_path:'https://example.test/cover.webp',package_prices:packages})

test('every existing Admin Catalog mutation invalidates one complete path family only after a successful write',async()=>{
 const paths=[['/'],['/books'],['/collaboration'],['/personalize/[bookID]','page'],['/api/templates','layout'],['/sitemap.xml']]
 for(const [file,body] of [
  ['pricing',{templateId:'DB_only_story',packageType:'supreme',expectedVersion:1,listPriceUsd:160,salePriceUsd:120}],
  ['settings',{templateId:'DB_only_story',catalogDisplayPackageType:'supreme'}],
  ['settings',{applyToAll:true,catalogDisplayPackageType:'basic'}],
  ['home-placements',{sectionKey:'brand_new',expectedVersion:1,templateIds:['DB_only_story']}],
 ])for(const mode of ['success','forbidden','invalid','write_error','conflict']){
  const invalidations=[],writes=[]
  const chain={update(data){writes.push(data);return chain},eq(){return chain},select(){return chain},maybeSingle(){return chain},then(resolve){return Promise.resolve({data:mode==='conflict'?null:file==='pricing'?{...packages[1],row_version:2}:[{template_id:'DB_only_story'}],error:mode==='write_error'?{message:'synthetic write failure'}:null}).then(resolve)}}
  const route=loadUi(`app/api/admin/catalog/${file}/route.ts`,{
   'next/server':{NextResponse:{json:Response.json}},
   'next/cache':{revalidatePath:(...args)=>invalidations.push(args)},
   '@/lib/adminAuth':{requireAdminCustomer:async()=>mode==='forbidden'?null:{customer_id:'admin'}},
   '@/lib/supabaseAdmin':{supabaseAdmin:{from:()=>chain,rpc:async()=>({data:2,error:['write_error','conflict'].includes(mode)?{message:'changed in another session'}:null})}},
  },globals)
  const response=await route.PATCH(new Request('https://example.test',{method:'PATCH',body:JSON.stringify(mode==='invalid'?{}:body)}))
  if(mode==='success'){assert.equal(response.status,200);assert.deepEqual(invalidations,paths)}
  else if(mode==='conflict'&&file==='settings'){
   assert.equal(response.status,404);assert.equal(invalidations.length,0)
  }else{assert.ok(response.status>=400);assert.equal(invalidations.length,0)}
 }
})

test('Personalize metadata,content and static params share DB authority;missing/inactive fail404 and loader failure is loud',async()=>{
 let book={bookID:'DB_only_story',title:'Live catalog name',description:'Live catalog description',coverUrl:'https://example.test/new.webp'},failure=false
 const reads=[],notFound=()=>{throw Error('NEXT_404')}
 const Page=loadUi('app/personalize/[bookID]/page.tsx',{
  react:{Suspense:'suspense'},'next/navigation':{notFound},
  '@/components/PersonalizePage':{default:'personalize-page',__esModule:true},'@/components/CustomizeAccessGate':{CustomizeAccessGate:'access-gate'},
  '@/lib/original-book-offers':{originalBookOffers:async()=>[{ format: 'basic' }]},
  '@/lib/homepage-banners':{getPublishedHomepageBanners:async()=>({})},
  '@/lib/template-catalog-server':{loadActiveTemplateDetail:async id=>{reads.push(id);if(failure)throw Error('DB unavailable');return book},loadActiveTemplateCatalog:async options=>{assert.equal(options.strict,true);if(failure)throw Error('DB unavailable');return book?[book]:[]}},
 },globals)
 const params={params:Promise.resolve({bookID:'DB_only_story'})}
 const metadata=await Page.generateMetadata(params)
 assert.equal(metadata.title,'Live catalog name - Storybook')
 assert.equal(metadata.description,'Live catalog description')
 assert.equal(metadata.openGraph.images[0].url,'https://example.test/new.webp')
 const tree=await Page.default(params)
 const storyProps=uiNodes(tree).find(node=>node.type==='personalize-page').props
 assert.equal(storyProps.initialBook,book)
 assert.equal(storyProps.originalAvailable,true)
 assert.deepEqual(Array.from(await Page.generateStaticParams(),x=>x.bookID),['DB_only_story'])
 assert.equal(Page.dynamic,'force-static');assert.equal(Page.dynamicParams,true);assert.equal(Page.revalidate,300)
 book=null
 await assert.rejects(Page.default(params),/NEXT_404/);await assert.rejects(Page.generateMetadata(params),/NEXT_404/)
 failure=true
 await assert.rejects(Page.generateStaticParams(),/DB unavailable/)
 await assert.rejects(Page.generateMetadata(params),/DB unavailable/)
 assert.ok(reads.every(id=>id==='DB_only_story'))
})

test('strict prerender catalog never silently produces a partial set on invalid pricing or invalid template identity',async()=>{
 for(const rows of [[row(),{...row(),template_id:'Bad',package_prices:[]}],[row(),{...row(),template_id:''}]]){
  const chain={select(){return chain},eq(){return chain},then(resolve){return Promise.resolve({data:rows,error:null}).then(resolve)}}
  const loader=loadUi('src/lib/template-catalog-server.ts',{'server-only':{},react:{cache:fn=>fn},'@/lib/supabaseAdmin':{supabaseAdmin:{from:()=>chain}}},globals)
  await assert.rejects(loader.loadActiveTemplateCatalog({strict:true}),e=>e.status===503)
 }
})

test('public ISR handlers throw transient load errors instead of returning cacheable error entries;missing keeps JSON404',async()=>{
 const failure=Object.assign(new Error('transient fixture DB failure'),{status:503})
 for(const file of ['app/api/templates/route.ts','app/api/templates/[templateId]/route.ts']){
  const api=loadUi(file,{'next/server':{NextResponse:{json:Response.json}},'@/lib/template-catalog-server':{loadActiveTemplateCatalog:async()=>{throw failure},loadActiveTemplateDetail:async()=>{throw failure}}})
  assert.equal(api.dynamic,'force-static');assert.equal(api.revalidate,60)
  await assert.rejects(api.GET(new Request('https://example.test'),{params:Promise.resolve({templateId:'DB_only_story'})}),e=>e===failure)
 }
 const api=loadUi('app/api/templates/[templateId]/route.ts',{'next/server':{NextResponse:{json:Response.json}},'@/lib/template-catalog-server':{loadActiveTemplateDetail:async()=>null}})
 const missing=await api.GET(new Request('https://example.test'),{params:Promise.resolve({templateId:'Inactive'})})
 assert.equal(missing.status,404);assert.equal((await missing.json()).error,'Template not found')
})

function cartHarness({invalid=false, page, offers=''}={}){
 const rpcCalls=[]
 const item={cart_item_id:'cart-a',creation_id:'creation-a',package_type:'supreme',quantity:2,status:'cart',order_id:null,price_at_purchase:70,creations:{template_id:'DB_only_story',templates:{...row(),package_prices:invalid?[]:packages}},_cover_state:'pending',_cover_bucket:'raw-private',_cover_path:null}
 const owner={ownerType:'customer',customerId:'owner-a'}
 const api=loadUi('app/api/cart/route.ts',{
  'next/server':{NextResponse:{json:Response.json}},
  '@/lib/checkout-owner':{resolveCheckoutOwner:async()=>owner,ownerFilter:()=>({owner_type:'customer',column:'customer_id',value:'owner-a'}),getRequestAnonSessionId:()=>null,requireCheckoutOrderReadAccess:async(_id,owner)=>({order:{},readOwner:owner}),checkoutOwnerErrorResponse:()=>null},
  '@/lib/storage-signing':{createSignedStorageUrlMap:async()=>new Map()},
  '@/lib/package-pricing-store':{},
  '@/lib/supabaseAdmin':{supabaseAdmin:{from(table){throw new Error(`unexpected table read ${table}`)},async rpc(name,args){rpcCalls.push({name,args});return{data:page ? page(item) : {items:[item],linkedOrders:[]},error:null}}}},
 },{URL,process:{env:{NEXT_PUBLIC_PERSONALIZED_PDF_OFFERS:offers}}})
 return {api,item,rpcCalls}
}

test('active cart projects the selected edition current price without writing stored snapshots;non-active read keeps its amount',async()=>{
 const h=cartHarness(),snapshot=JSON.stringify(h.item)
 const response=await h.api.GET(new Request('https://example.test/api/cart'))
 assert.equal(response.status,200)
 const line=(await response.json()).items[0]
 assert.equal(line.unit_price_usd,89);assert.equal(line.price_at_purchase,70)
 assert.equal(JSON.stringify(h.item),snapshot)
 assert.equal(h.rpcCalls[0].name,'get_cart_page')
 assert.equal(JSON.stringify(h.rpcCalls[0].args),JSON.stringify({p_owner_type:'customer',p_owner_id:'owner-a',p_ids:[],p_order_id:null,p_status:null}))
 const history=await h.api.GET(new Request('https://example.test/api/cart?orderId=history&status=ordered'))
 assert.equal((await history.json()).items[0].unit_price_usd,70)
 assert.equal(JSON.stringify(h.rpcCalls[1].args),JSON.stringify({p_owner_type:'customer',p_owner_id:'owner-a',p_ids:[],p_order_id:'history',p_status:'ordered'}))
 const invalid=await cartHarness({invalid:true}).api.GET(new Request('https://example.test/api/cart'))
 assert.equal(invalid.status,503);assert.match(invalid.headers.get('cache-control'),/private, no-store/)
})

function giftLine(format) {
  return {
    cart_item_id: 'gift-' + format, order_id: 'gift-order-' + format, status: 'ordered',
    quantity: 1, package_type: format, price_at_purchase: format === 'softcover' ? 25.51 : 9.62,
    creations: { template_id: 'DB_only_story', customize_snapshot: { source: 'christmas-gift' }, templates: row() },
  }
}

const unpaid = item => ({ order_id: item.order_id, order_status: 'unpaid', payment_id: null })

test('mini cart and Cart price normal books even with unpaid direct gifts for the same story', async () => {
  const prices = [...packages, { package_type: 'digital', list_price_usd: 15, row_version: 1 }]
  const gifts = ['softcover', 'digital'].map(format => {
    const gift = giftLine(format)
    gift.creations.templates.package_prices = prices
    return gift
  })
  const pdf = {
    ...giftLine('digital'), cart_item_id: 'regular-pdf', order_id: 'regular-order',
    creations: { template_id: 'DB_only_story', templates: { ...row(), package_prices: prices } },
  }
  const h = cartHarness({
    page: item => ({ items: [...gifts, item, pdf], linkedOrders: [...gifts, pdf].map(unpaid) }),
    offers: 'DB_only_story@1',
  })
  const response = await h.api.GET(new Request('https://example.test/api/cart'))
  assert.equal(response.status, 200)
  const { items } = await response.json()
  assert.deepEqual(items.map(i => [i.cart_item_id, i.quantity, i.unit_price_usd]), [['cart-a', 2, 89], ['regular-pdf', 1, 15]])
})

for (const format of ['softcover', 'digital']) {
  test('unpaid gift ' + format + ' alone yields a valid empty active cart and preserves the stored line', async () => {
    const gift = giftLine(format)
    const h = cartHarness({ page: () => ({ items: [gift], linkedOrders: [unpaid(gift)] }) })
    const active = await h.api.GET(new Request('https://example.test/api/cart?status=cart'))
    assert.equal(active.status, 200)
    assert.deepEqual(await active.json(), { items: [] })
    const saved = await h.api.GET(new Request('https://example.test/api/cart?ids=' + gift.cart_item_id))
    assert.equal(saved.status, 200)
    const { items } = await saved.json()
    assert.equal(items[0].cart_item_id, gift.cart_item_id)
    assert.equal(items[0].unit_price_usd, gift.price_at_purchase)
  })
}

test('a mixed cart still rejects missing regular prices and unmarked unsupported editions', async () => {
  const gift = giftLine('softcover')
  for (const invalid of [true, false]) {
    const h = cartHarness({ invalid, page: item => ({
      items: [gift, invalid ? item : { ...item, package_type: 'softcover' }], linkedOrders: [unpaid(gift)],
    }) })
    const response = await h.api.GET(new Request('https://example.test/api/cart'))
    assert.equal(response.status, 503)
    assert.match((await response.json()).error, /current book prices/)
  }
})

test('cart prices never fall back to the public display package,including mini cart;invalid selected-edition amounts fail closed',()=>{
 const price=loadUi('src/lib/cart-price.ts')
 const item={id:'one',bookID:'DB_only_story',book:{price:39,title:'Fixture'},priceAtPurchase:89,quantity:2}
 assert.equal(price.cartItemUnitPrice(item)*item.quantity,178)
 for(const value of [undefined,null,0,-1,NaN,Infinity,'89'])assert.throws(()=>price.cartItemUnitPrice({...item,priceAtPurchase:value}),/current book prices/)
 for(const file of ['app/cart/page.tsx','app/cart/CartItemsList.tsx','app/checkout/page.tsx','app/checkout/CheckoutItemsSection.tsx','components/cart/MiniCart.tsx']){
  const source=readFileSync(new URL('../'+file,import.meta.url),'utf8')
  assert.doesNotMatch(source,/priceAtPurchase\s*\?\?\s*item\.book\.price/)
  assert.match(source,/cartItemUnitPrice/)
 }
})

test('changed Catalog prices render consistently in card,C,Preview,dialog,cart,checkout and mini cart in both currencies',()=>{
 const react={memo:fn=>fn,useEffect(){},useLayoutEffect(){},useCallback:fn=>fn,useMemo:fn=>fn(),useRef:()=>({current:null}),useState:v=>[typeof v==='function'?v():v,()=>{}],useId:()=> 'fixture'}
 const t=loadUi('src/lib/i18n-messages.ts').getUiMessage
 for(const currency of ['USD','JPY'])for(const edition of ['basic','supreme']){
  const stubs={react,'react-dom':{createPortal:node=>node},'@/components/Button':{Button:'button'},'@/components/BookCardCover':{BookCardCover:'cover'},'@/components/OrderCoverImage':{default:'cover',__esModule:true},'@/lib/useI18n':{useI18n:()=>({t})},'@/contexts/GlobalContext':{useGlobalContext:()=>({displayCurrency:currency})},'framer-motion':{AnimatePresence:'animation',motion:new Proxy({},{get:()=> 'motion'})}}
  const load=file=>loadUi(file,stubs,{...globals,document:{body:{}}})
  const book=load('src/lib/book-catalog.ts').templateRowToBook({...row(),catalog_display_package_type:edition,package_prices:[{...packages[0],list_price_usd:65,sale_price_usd:51},{...packages[1],list_price_usd:155,sale_price_usd:123}]})
  const model=book.packagePricing[edition],unit=model.effectivePriceUsd,item={id:'line',bookID:book.bookID,quantity:2,priceAtPurchase:unit,book:{...book,price:1},personalization:{bookType:edition}}
  const noop=()=>{}
  const views=[
   load('components/BookCard.tsx').BookCard({book,isFavorite:false,coverSrc:'',title:book.title,onClick:noop,onFavoriteClick:noop}),
   load('components/personalize/product/EditionCards.tsx').default({pricing:book.packagePricing,currency}),
   load('components/personalize/PreviewYourBookPanel.tsx').PreviewYourBookPanel({value:edition,pricing:book.packagePricing,currency,childName:'Mia',voiceReady:false,actions:null,onChange:noop,onDetails:noop,onVoice:noop,onMessage:noop}),
   load('components/personalize/EditionDetailsDialog.tsx').EditionDetailsDialog({edition,selected:edition,price:model,currency,onChoose:noop,onClose:noop}),
  ]
  const format=load('src/lib/locale-pricing.ts').formatDisplayCurrency
  for(const view of views)assert.ok(uiText(view).includes(format(unit,currency)))
  const list=load('app/cart/CartItemsList.tsx').CartItemsList({items:[item],selectedIds:['line'],dedicationChoices:{},t,displayCurrency:currency})
  const checkout=load('app/checkout/CheckoutItemsSection.tsx').CheckoutItemsSection({items:[item],remainingCartItems:[],selectedCurrency:currency,t,resolveCoverUrl:()=>null,resolveCoverStatus:()=> 'pending'})
  const Mini=load('components/cart/MiniCart.tsx').MiniCart
  const miniProps={open:true,anchorRef:{current:null},items:[item],displayCurrency:currency,isHydrated:true}
  const mini=Mini(miniProps)
  for(const view of [list,checkout,mini])assert.ok(uiText(view).includes(format(unit*2,currency)))
  const error=Mini({...miniProps,items:[{...item,priceAtPurchase:undefined}]})
  assert.ok(uiNodes(error).some(node=>node.props?.role==='alert'))
  assert.doesNotMatch(uiText(error),/\$2\.00/)
 }
})

function cartProvider(fetch) {
 let cursor=0,context
 const cells=[],fixture=cartHarness().item
 const react={
  createContext:()=>({Provider:props=>{context=props.value;return null}}),useContext(){},
  useState:initial=>{const i=cursor++;if(!(i in cells))cells[i]=typeof initial==='function'?initial():initial;return[cells[i],value=>{cells[i]=typeof value==='function'?value(cells[i]):value}]},
  useRef:value=>({current:value}),useMemo:fn=>fn(),useCallback:fn=>fn,useEffect(){},useLayoutEffect(){},
 }
 const provider=loadUi('contexts/GlobalContext.tsx',{
  react:{__esModule:true,default:react,...react},'@/lib/supabase':{supabase:{}},'@/components/Button':{Button:'button'},'@/app/actions/auth':{},
 },{...globals,fetch}).GlobalProvider
 const render=()=>{cursor=0;provider({children:null,suspendAuthSync:true});return context}
 return {render,fixture}
}

test('late quantity and start receipts keep the new price while binding the correct order',async()=>{
 for(const action of ['updateCartQuantity','updateCheckoutQuantity']){
  let payload,finish
  const {fixture,render}=cartProvider(async (_url,init)=>{
   if(init?.method==='PATCH') return new Promise(resolve=>{finish=()=>resolve(Response.json({priceAtPurchase:89}))})
   return Response.json({items:[payload]})
  })
  payload={...fixture,unit_price_usd:89}
  await render().refreshCart()
  render().hydrateCheckoutItems([payload])
  const old=render()
  const pending=old[action](fixture.cart_item_id,3)
  payload={...fixture,package_type:'basic',unit_price_usd:39,quantity:3}
  await render().refreshCart()
  finish();assert.equal(await pending,true)
  const check=()=>{
   const current=render()
   for(const line of [current.cart[0],current.checkoutItems[0]]){
    assert.equal(line.personalization.bookType,'basic')
    assert.equal(line.priceAtPurchase,39)
    assert.equal(line.quantity,3)
   }
  }
  check()
  old.reconcileCartItemPrices([{cartItemId:fixture.cart_item_id,packageType:'supreme',priceAtPurchase:89}],'bound')
  check()
  assert.equal(render().cart[0].orderId,'bound')
  old.reconcileCartItemPrices([{cartItemId:fixture.cart_item_id,packageType:'basic',priceAtPurchase:41}],'bound')
  assert.equal(render().checkoutItems[0].priceAtPurchase,41)
 }
})

test('GlobalContext exposes cart and checkout load errors,clears them on a valid server price,and never uses stored/display fallback',async()=>{
 let fail=true,context
 const {render:draw,fixture}=cartProvider(async()=>fail?new Response('{}',{status:503}):Response.json({items:[{...fixture,unit_price_usd:123}]}))
 const render=()=>context=draw()
 await render().refreshCart();assert.match(render().cartLoadError,/current book prices/);assert.equal(context.cart.length,0)
 fail=false;await context.refreshCart();assert.equal(render().cartLoadError,null);assert.equal(context.cart[0].priceAtPurchase,123)
 context.hydrateCheckoutItems([{...fixture,unit_price_usd:undefined}]);assert.match(render().checkoutLoadError,/current book prices/);assert.equal(context.checkoutItems.length,0)
 context.hydrateCheckoutItems(null);assert.match(render().checkoutLoadError,/current book prices/)
 context.hydrateCheckoutItems([{...fixture,unit_price_usd:123}]);assert.equal(render().checkoutLoadError,null);assert.equal(context.checkoutItems[0].priceAtPurchase,123)
 context.hydrateCheckoutItems(null);render();context.restoreCheckout([]);assert.equal(render().checkoutLoadError,null)
 const checkout=readFileSync(new URL('../app/checkout/page.tsx',import.meta.url),'utf8')
 // New-order item hydration keeps its loud price error; returning orders now
 // hydrate the complete order/items together and expose a retryable restore error.
 assert.equal(checkout.match(/\.catch\(\(\) => \{ if \(!cancelled\) hydrateCheckoutItems\(null\); \}\)/g)?.length,1)
 assert.match(checkout,/const itemsResponsePromise = fetch\(`\/api\/cart\?orderId=[\s\S]*?fetch\(`\/api\/orders\/[\s\S]*?await itemsResponsePromise/)
 assert.match(checkout,/if \(orderRestoreError\) return \(\s*<div role="alert"/)
})

test('Admin saves an original sale only on the selected English offer and never changes publication or artwork',async()=>{
 const filters=[],writes=[],targets=[],invalidations=[]
 const chain={update(value){writes.push(value);return this},eq(k,v){filters.push([k,v]);return this},select(){return this},
   async maybeSingle(){return {data:{list_price_usd:4.9,sale_price_usd:3.9,display_discount_percent:20,row_version:4},error:null}}}
 const api=loadUi('app/api/admin/catalog/pricing/route.ts',{
   'next/server':{NextResponse:{json:Response.json}},
   '@/lib/catalog-cache':{invalidatePublicCatalogCache:()=>invalidations.push(true)},
   '@/lib/adminAuth':{requireAdminCustomer:async()=>({customer_id:'admin'})},
   '@/lib/supabaseAdmin':{supabaseAdmin:{from:table=>{targets.push(table);return chain}}},
 },globals)
 const response=await api.PATCH(new Request('https://example.test',{method:'PATCH',body:JSON.stringify({
   templateId:'aurora',editionGroup:'original',packageType:'digital',expectedVersion:3,listPriceUsd:4.9,salePriceUsd:3.9,displayDiscountPercent:20,
 })}))
 assert.equal(response.status,200)
 assert.deepEqual(targets,['original_book_offers'])
 assert.deepEqual(filters,[['template_id','aurora'],['language','en'],['format','digital'],['price_version',3]])
 assert.deepEqual(JSON.parse(JSON.stringify(writes)),[{list_price_usd:4.9,sale_price_usd:3.9,display_discount_percent:20,price_usd:3.9,price_version:4}])
 assert.equal((await response.json()).packagePrice.effectivePriceUsd,3.9)
 assert.equal(invalidations.length,1)
})

test('checkout returns a book without its stale order binding, Cart removes only after a receipt', async()=>{
 let payload, confirm, slow, sendOld
 const {fixture,render}=cartProvider(async (_url,init)=>{
   if(init?.method==='DELETE'){
     assert.equal(JSON.parse(init.body).orderId,'bound')
     return new Promise(resolve=>{confirm=()=>resolve(Response.json({ok:true}))})
   }
   if(slow)return new Promise(resolve=>{sendOld=()=>resolve(Response.json({items:[payload]}))})
   return Response.json({items:[payload]})
 })
 payload={...fixture,order_id:'bound',unit_price_usd:89,quantity:2}
 render().hydrateCheckoutItems([payload])
 const book=render().checkoutItems[0]
 render().removeFromCheckout(book.id,book)
 assert.equal(render().checkoutItems.length,0)
 assert.equal(render().cart.length,1)
 assert.equal(render().cart[0].orderId,undefined)
 assert.equal(render().cart[0].quantity,2)
 await render().refreshCart()
 const provider=render()
 slow=true
 const staleRead=provider.refreshCart()
 const pending=provider.removeFromCart(book.id)
 assert.equal(render().cart.length,1)
 confirm()
 assert.equal(await pending,true)
 sendOld()
 await staleRead
 assert.equal(render().cart.length,0)
})

test('cold order return refreshes the entire Cart and current prices even if its first read finishes last',async()=>{
 const runtime=customerRuntime()
 let context
 runtime.react.createContext=()=>({Provider:props=>{context=props.value;return null}})
 const first=deferred(),fresh=deferred(),reads=[]
 const fetch=async url=>{
   if(url!=='/api/cart')return Response.json({items:[]})
   reads.push(url)
   return reads.length===1?first.promise:fresh.promise
 }
 const Provider=runtime.load('contexts/GlobalContext.tsx',{
   '@/lib/supabase':{supabase:{}},'@/components/Button':{Button:'button'},'@/app/actions/auth':{},
 },{fetch}).GlobalProvider
 runtime.mount(Provider,{children:null,suspendAuthSync:true})
 await runtime.flush()
 assert.equal(reads.length,1)
 const line={...cartHarness().item,order_id:'bound',unit_price_usd:36}
 context.hydrateCheckoutItems([line])
 await runtime.flush()
 const book=context.checkoutItems[0]
 assert.equal(book.priceAtPurchase,36)
 context.removeFromCheckout(book.id,book)
 await runtime.flush()
 assert.equal(context.cartInitializing,true)
 assert.equal(reads.length,2)
 fresh.resolve(Response.json({items:[{...line,order_id:null,unit_price_usd:49},
   {...line,cart_item_id:'other',order_id:null,unit_price_usd:29}]}))
 await runtime.flush()
 first.resolve(Response.json({items:[line]}))
 await runtime.flush()
 assert.equal(context.cartInitializing,false)
 assert.equal(context.cart.length,2)
 assert.equal(context.cart[0].priceAtPurchase,49)
 assert.equal(context.cart[0].orderId,undefined)
 assert.equal(context.cart[1].id,'other')
 let delegated=0
 const release=context.registerCheckoutRemoval(async id=>{delegated++;return id===book.id})
 assert.equal(await context.removeFromCart(book.id),true)
 assert.equal(delegated,1)
 release()
 runtime.unmount()
})
