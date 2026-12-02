import type { LegalSection, LegalTextItem } from '@/lib/footer-legal-content'

function TextItem({ item }: { item: LegalTextItem }) {
  return <>{item.label && <strong>{item.label} </strong>}{item.href
    ? <a href={item.href} target="_blank" rel="noopener noreferrer">{item.text}</a>
    : item.text}</>
}

export function ReadingSections({ sections }: { sections: LegalSection[] }) {
  return sections.map((section, i) => <section key={i}>
    {section.title && <h3>{section.title}</h3>}
    {section.paragraphs?.map((item, j) => <p key={j}><TextItem item={item} /></p>)}
    {!!section.bullets?.length && <ul>{section.bullets.map((item, j) =>
      <li key={j}><TextItem item={item} /></li>)}</ul>}
  </section>)
}
