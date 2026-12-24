import { createHash } from 'node:crypto'
import { createElement } from 'react'
import { render } from '@react-email/render'
import { DeliveryEmail } from '@/components/emails/DeliveryEmail'
import { PrintReleasedEmail } from '@/components/emails/PrintReleasedEmail'
import { emailAsset } from '@/components/emails/EmailLayout'
import { originalBodyFingerprint } from '@/lib/release-mail-body'

type Context = { upgradeOffer?: import('./book-upgrade-offer').UpgradeOffer | null; kind:'pdf'|'print'; firstName?:string|null; orderId:string; displayId?:string|null;
  gift?:boolean; standardPhysical?:boolean; edition?:string|null; bookTitle?:string; coverImageUrl?:string|null }

export async function releaseTemplateSnapshot(c:Context) {
  // Signed links (and their expiry) are generated separately for the actual send.
  const coverMarker='https://release-action.invalid/cover.png'
  const template=(coverImageUrl:string)=>c.kind==='pdf' ? createElement(DeliveryEmail,{
    editorSource:true,songDownloadUrl:c.gift?'#song':undefined,standardPhysical:c.standardPhysical,pdfOnly:c.edition==='digital',firstName:c.firstName,displayId:c.displayId,orderId:c.orderId,
    coverImageUrl,orderUrl:'#order',downloadUrl:'#pdf',upgradeOffer:c.upgradeOffer,voiceUpgradeUrl:c.edition==='basic' && c.upgradeOffer!==null?'#upgrade':undefined,
    voiceMaterialsUrl:c.edition==='supreme'?'#materials':undefined,privacyUrl:c.edition==='supreme'?'#privacy':undefined,
  }) : createElement(PrintReleasedEmail,{editorSource:true,standardPhysical:c.standardPhysical,firstName:c.firstName,orderId:c.orderId,bookTitle:c.bookTitle ?? ''})
  const original=await render(template(coverMarker))
  const cover=c.coverImageUrl || emailAsset('cover-placeholder.png')
  return { fingerprint:createHash('sha256').update(original).digest('hex'),
    html:cover.startsWith('data:image/jpeg;base64,') ? await render(template(cover)) :
      original.replaceAll(coverMarker,()=>cover.replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;')) }
}

export async function releaseRenderNote(note:string|undefined,c:Context) {
  const fingerprint=originalBodyFingerprint(note)
  if(fingerprint && fingerprint===(await releaseTemplateSnapshot(c)).fingerprint)return undefined
  return note
}
