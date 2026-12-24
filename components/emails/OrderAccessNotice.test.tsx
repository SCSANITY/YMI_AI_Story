import assert from 'node:assert/strict'
import test from 'node:test'
import { render } from '@react-email/render'
import { AbandonmentEmail, buildAbandonmentEmailCopy } from './AbandonmentEmail'
import { DeliveryEmail } from './DeliveryEmail'
import { LogisticsUpdateEmail } from './LogisticsUpdateEmail'
import { ORDER_ACCESS_NOTICE_TEXT } from './OrderAccessNotice'
import { OrderReceiptEmail } from './OrderReceiptEmail'

const noticePattern = /To securely view this order on another device/i

test('renders the shared secure-access notice in all three order-link emails', async () => {
  const emails = [
    <OrderReceiptEmail
      key="confirmation"
      orderId="order-1"
      items={[{ name: "Mia's Story", quantity: 1, unitPrice: 29 }]}
      total={29}
      trackUrl="https://www.ymistory.com/orders/order-1"
    />,
    <DeliveryEmail
      key="delivery"
      orderId="order-1"
      orderUrl="https://www.ymistory.com/orders/order-1"
      downloadUrl="https://www.ymistory.com/download/order-1"
    />,
    <LogisticsUpdateEmail
      books={[]}
      key="logistics"
      orderId="order-1"
      orderUrl="https://www.ymistory.com/orders/order-1"
      status="shipped"
      statusLabel="Shipped"
    />,
  ]

  for (const email of emails) {
    const html = await render(email)
    assert.match(html, noticePattern)
    assert.match(html, /using this email address/i)
    assert.equal((html.match(noticePattern) ?? []).length, 1)
  }
})

test('keeps the unpaid checkout-resume email outside the order-access promise', async () => {
  const html = await render(
    <AbandonmentEmail
      stage={1}
      resumeUrl="https://www.ymistory.com/checkout?orderId=order-1"
      items={[]}
    />
  )

  assert.doesNotMatch(html, noticePattern)
  assert.doesNotMatch(html, new RegExp(ORDER_ACCESS_NOTICE_TEXT, 'i'))
})

test('personalizes the subject and salutation without borrowing one child’s name for another book', async () => {
  const items = [{ name: "Mia's Forest Adventure", quantity: 1, childName: '  Mia  ', edition: 'personalised' as const }]
  const copy = buildAbandonmentEmailCopy(1, items, ' Sophie ')
  assert.equal(copy.subject, 'A little adventure is waiting for Mia')
  assert.equal(copy.greeting, 'Hi Sophie,')
  assert.equal(buildAbandonmentEmailCopy(2, items).subject, 'Where will Mia’s story take you?')
  assert.equal(buildAbandonmentEmailCopy(3, items).subject, 'A story Mia can call their own')

  const mixedItems = [...items, { name: "Jack's Ocean Adventure", quantity: 2, childName: 'Jack', edition: 'personalised' as const }]
  const mixedCopy = buildAbandonmentEmailCopy(2, mixedItems)
  assert.equal(mixedCopy.subject, 'Where will the story take you?')
  assert.equal(mixedCopy.greeting, 'Hi there,')
  assert.match(mixedCopy.paragraphs.join(' '), /The books you chose are still in your basket/)
  assert.doesNotMatch(mixedCopy.paragraphs.join(' '), /Mia|Jack/)
  const html = await render(
    <AbandonmentEmail stage={2} resumeUrl="https://www.ymistory.com/checkout?orderId=order-1" items={mixedItems} />
  )
  assert.match(html, /Mia(?:'|&#x27;)s Forest Adventure/)
  assert.match(html, /Jack(?:'|&#x27;)s Ocean Adventure/)
  assert.match(html, /2 copies/)
})

test('uses natural unpaid-reminder copy when a legacy item has no child name', () => {
  const copy = buildAbandonmentEmailCopy(3, [{ name: 'Forest Adventure', quantity: 1, edition: 'personalised', packageType: 'basic' }])
  assert.equal(copy.subject, 'A story to call their own')
  assert.equal(copy.greeting, 'Hi there,')
  assert.match(copy.paragraphs.join(' '), /imagine your child reaching/)
})

test('all reminder stages label mixed lines and avoid shared personalisation or print promises', async () => {
  const items = [
    { name: 'Forest', childName: 'Mia', edition: 'personalised', packageType: 'digital', quantity: 1 },
    { name: 'Ocean', childName: 'Mia', edition: 'original', packageType: 'supreme', quantity: 2 },
  ] as const
  for (const stage of [1, 2, 3] as const) {
    const copy = buildAbandonmentEmailCopy(stage, items)
    assert.doesNotMatch(JSON.stringify(copy), /Mia|hardcover|see(ing)? themselves|their name|on the shelf|packed for/i)
    const html = await render(<AbandonmentEmail stage={stage} items={items} resumeUrl="#resume" />)
    assert.match(html, /Forest[\s\S]*Personalised · PDF Only[\s\S]*Ocean[\s\S]*Original · Hardcover \+ Voice · 2 copies/)
    assert.equal((html.match(/href="#resume"/g) ?? []).length, 1)
  }
})

test('personalised PDFs keep child copy and physical editions keep the original hardcover wording', () => {
  const book = { name: 'Ocean', childName: 'Mia', edition: 'personalised' as const, quantity: 1 }
  const pdf = { ...book, packageType: 'digital' }
  const voice = { ...book, packageType: 'supreme' }
  assert.match(buildAbandonmentEmailCopy(1, [voice]).preheader, /personalised hardcover/)
  assert.match(buildAbandonmentEmailCopy(1, [pdf]).paragraphs[0], /with Mia/)
  assert.match(buildAbandonmentEmailCopy(3, [pdf]).paragraphs[0], /Mia seeing their name/)
  assert.doesNotMatch(JSON.stringify(buildAbandonmentEmailCopy(1, [voice, pdf])), /hardcover/i)
  assert.doesNotMatch(JSON.stringify(buildAbandonmentEmailCopy(3, [voice, pdf])), /on the shelf|packed for/)
})

test('unknown metadata never supplies a guessed edition and hidden lines still inform the copy', async () => {
  const unknown = { name: 'Forest', quantity: 1, packageType: 'digital' }
  const copy = buildAbandonmentEmailCopy(3, [unknown])
  assert.match(copy.paragraphs[0], /your child getting to the end/)
  const html = await render(<AbandonmentEmail stage={1} resumeUrl="#resume"
    items={[unknown, { name: 'Sea', quantity: 2, packageType: 'constructor' }]} />)
  assert.match(html, />PDF Only</)
  assert.match(html, />2 copies</)
  assert.doesNotMatch(html, /personalised|original ·|hardcover|constructor/i)
  const printed = { ...unknown, childName: 'Mia', edition: 'personalised' as const, packageType: 'basic' }
  const nine = [...Array(8).fill(printed), { ...unknown, edition: 'original' as const }]
  assert.doesNotMatch(JSON.stringify(buildAbandonmentEmailCopy(1, nine)), /hardcover|Mia|their name/i)
})

test('shipped email links directly to a validated carrier URL and labels tracking-only updates', async () => {
  const trackingUrl = 'https://carrier.example/track/123'
  const html = await render(
    <LogisticsUpdateEmail
      books={[]}
      orderId="order-1"
      orderUrl="https://www.ymistory.com/orders/order-1"
      status="shipped"
      statusLabel="Shipped"
      trackingUrl={trackingUrl}
      trackingNumber="123"
      isTrackingUpdate
    />
  )

  assert.match(html, new RegExp(trackingUrl.replaceAll('/', '\\/')))
  assert.match(html, /Shipping Details Were Updated/i)
  assert.match(html, /Track Shipment/i)
})
