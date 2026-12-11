import { test } from 'node:test'
import assert from 'node:assert/strict'
import { choosePrintPurchase, type PrintPurchase } from './print-purchase'

const a:PrintPurchase = {order:'a',item:'first',displayId:'A',quantity:1,edition:'Hardcover',released:false}
const b:PrintPurchase = {...a,order:'b',item:'second',displayId:'B'}

test('a shared job requires a choice and honors the order detail entry', () => {
  assert.equal(choosePrintPurchase([a,b]),null)
  assert.equal(choosePrintPurchase([a,b],b),b)
  assert.equal(choosePrintPurchase([a,b],undefined,b.item),b)
})
test('only the remaining pending purchase defaults, including after an upgrade', () => {
  assert.equal(choosePrintPurchase([{...a,released:true},b]),b)
  assert.equal(choosePrintPurchase([a]),a)
  assert.equal(choosePrintPurchase([a],b),null)
  assert.equal(choosePrintPurchase([a],undefined,b.item),null)
})
test('two different copies from one order still require exact line identity', () => {
  const second = {...b,order:a.order}
  assert.equal(choosePrintPurchase([a,second]),null)
  assert.equal(choosePrintPurchase([a,second],b),null)
  assert.equal(choosePrintPurchase([a,second],second),second)
})
