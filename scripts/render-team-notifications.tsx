import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { renderEmailTemplatePreview } from '@/lib/email-template-catalog'

async function run() {
  const folder = process.argv[2]
  if (!folder) throw new Error('Pass a local output folder')
  await mkdir(folder, { recursive: true })
  const logo = await readFile('public/email-assets/logo-full.png')
  process.env.EMAIL_ASSET_BASE = 'local-assets'
  for (const id of ['new-order', 'voice-upgrade']) {
    const html = await renderEmailTemplatePreview('team-' + id)
    if (!html) throw new Error('No preview')
    await writeFile(
      join(folder, id + '.html'),
      html.replaceAll('local-assets/logo-full.png', 'data:image/png;base64,' + logo.toString('base64')),
    )
  }
}
void run()
