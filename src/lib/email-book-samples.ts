import type { MaterialItem } from '@/lib/order-materials'

type Format = MaterialItem['package_type'] | 'softcover'
type Edition = NonNullable<MaterialItem['edition']>
export type SampleControls = Partial<Record<'Order' | 'Edition' | 'Format' | 'Books' | 'Recording', string>>
export type BookSample = {
  id: string
  label: string
  controls: SampleControls
  edition: Edition
  formats: Format[]
  gift?: boolean
  missing: number
}

const formats: Format[] = ['basic', 'supreme', 'digital']
const editions: Edition[] = ['personalised', 'original']
const formatLabels = { softcover: 'Softcover', digital: 'PDF Only', basic: 'Hardcover', supreme: 'Hardcover + Voice' }
const editionLabels = { personalised: 'Personalised', original: 'Standard' }

function singleSample(edition: Edition, format: Format, id: string): BookSample {
  const controls = { Edition: editionLabels[edition], Format: formatLabels[format] }
  return { id, controls, edition, formats: [format], missing: 0, label: Object.values(controls).join(' · ') }
}

const regularDeliverySamples = editions.flatMap(edition => formats.map(format => {
  const legacyId = format === 'basic' ? 'default' : 'voice'
  const id = edition === 'personalised' && format !== 'digital' ? legacyId : edition + '-' + format
  return singleSample(edition, format, id)
}))

const giftSamples: BookSample[] = (['digital','softcover'] as const).map(format => ({
  id:'christmas-gift-' + format, label:'Christmas Gift · ' + formatLabels[format],
  controls:{ Edition:'Christmas Gift', Format:formatLabels[format] },
  edition:'personalised', formats:[format], missing:0, gift:true,
}))
export const deliverySamples = [...regularDeliverySamples, ...giftSamples]

export const printSamples = deliverySamples.filter(sample => sample.formats[0] !== 'digital')

function receiptSamples(sample: BookSample, order: string): BookSample[] {
  const count = sample.formats.filter(format => format === 'supreme').length
  const base = { ...sample, controls: { Order: order, ...sample.controls } }
  if (!count) return [base]
  return Array.from({ length: count + 1 }, (_, i) => {
    const missing = count - i
    const state = count === 1 ? 'Needed' : missing + ' needed'
    const recording = missing ? state : 'Received'
    const suffix = missing === 0 ? 'ready' : missing === count ? 'pending' : 'partial'
    return { ...base, missing, id: base.id + '-' + suffix, controls: { ...base.controls, Recording: recording },
      label: base.label + ' · ' + recording }
  })
}

const mixedFormats: Format[][] = [
  ['basic', 'supreme'], ['digital', 'basic'], ['digital', 'supreme'], ['supreme', 'supreme'],
]
export const confirmationSamples = [
  ...deliverySamples.flatMap(sample => receiptSamples(sample, 'Single book')),
  ...receiptSamples({
    id: 'shelf-three', edition: 'personalised', formats: ['basic', 'digital', 'basic'],
    label: '3 books · 1 missing cover', controls: { Books: '3 books · 1 missing cover' }, missing: 0,
  }, 'Mixed order'),
  ...mixedFormats.flatMap(formats => {
    const label = formats[0] === formats[1] ? formatLabels[formats[0]] + ' × 2'
      : formats.map(format => formatLabels[format] + ' × 1').join(', ')
    const id = formats[0] === 'basic' ? 'mixed-voice' : 'mixed-' + formats.join('-')
    return receiptSamples({ id, edition: 'personalised', formats, missing: 0, label, controls: { Books: label } }, 'Mixed order')
  }),
]

// Reuse published example artwork only. No customer creation or signed URL in Admin.
const shelfSamples = [
  { child: 'Cici', story: 'Christmas Aurora', image: 'aurora' },
  { child: 'Kelvin', story: 'Christmas Lantern', image: 'lantern' },
  { child: 'Sophie', story: 'Secret Journey Through Eight Plants', image: null },
]

export function sampleBooks(sample: BookSample) {
  return sample.formats.map((format, index) => {
    if (sample.gift || format === 'softcover') return {
      coverImageUrl: undefined, name: "Sophie's Girl and the Christmas Aurora", child_name:'Sophie', edition:sample.edition,
      source:'christmas-gift', package_type:format, quantity:format==='softcover'?2:1, unitPrice:format==='softcover'?199:75,
    }
    const shelf = sample.formats.length > 1 ? shelfSamples[index] : undefined
    const mia = format === 'supreme'
    const child = shelf?.child ?? (mia ? 'Mia' : 'Sophie')
    const story = shelf?.story ?? (mia ? 'Space Mission' : 'Secret Journey Through Eight Plants')
    const coverImageUrl = shelf?.image ? 'https://www.ymistory.com/gifts/christmas/' + shelf.image + '.webp' : undefined
    const original = sample.edition === 'original'
    const unitPrice = original ? { basic: 38, supreme: 70, digital: 4.9 }[format]
      : { basic: 36, supreme: 59, digital: 9.9 }[format]
    return { coverImageUrl, name: original ? story : child + "'s " + story, child_name: original ? null : child,
      edition: sample.edition, package_type: format, quantity: 1, unitPrice }
  })
}

