import * as React from 'react'
import { Img, Section, Text } from '@react-email/components'
import { bookOutline, emailAsset, emailTheme } from './EmailLayout'

export type EmailBook = {
  name: string
  quantity: number
  coverImageUrl?: string
  previewCover?: boolean
  packageType?: string | null
}

const formats: Record<string, string> = {
  basic: 'Hardcover', supreme: 'Hardcover + Voice', digital: 'PDF Only', softcover: 'Softcover',
}

export function emailBookFormat(packageType?: string | null) {
  return packageType && Object.hasOwn(formats, packageType) ? formats[packageType] : undefined
}

function Shelf({ books, caption }: { books: EmailBook[]; caption: string }) {
  const width = books.length === 2 || books.length === 4 ? 490 : 710
  return (
    <Section style={{ ...styles.outer, width: '100%', maxWidth: width, padding: 6 }}>
      <Section style={{ ...styles.inner, padding: 0 }}>
        <div className="ym-shelf" style={{ padding: '16px 12px 17px', fontSize: 0, textAlign: 'center' }}>
          {books.map((book, index) => (
            <div key={index} className="ym-volume" style={{
              display: 'inline-block', verticalAlign: 'top', width: width === 490 ? '50%' : '33.33%', maxWidth: 220,
            }}>
              <div className="ym-inset" style={{ padding: '8px 10px 12px' }}>
                <Img src={book.coverImageUrl || emailAsset('cover-placeholder.png')} alt={book.name} width="186"
                  style={{ width: '100%', maxWidth: 186, aspectRatio: '1', objectFit: 'contain', height: 'auto',
                    margin: '0 auto', borderRadius: 6, ...bookOutline(book.coverImageUrl), boxShadow: '0 4px 9px #70451625' }} />
                <div className="ym-book-name" style={{
                  margin: '12px auto 0', font: 'bold 17px/1.24 Georgia,serif', color: '#6b4a23',
                  minHeight: '2.48em', maxWidth: 163, textWrap: 'balance', overflowWrap: 'anywhere',
                }}>{book.name}</div>
                <div className="ym-book-format" style={{ margin: '5px auto 0', font: '12px/1.4 Segoe UI,Arial,sans-serif', color: '#805c33' }}>
                  {emailBookFormat(book.packageType)}{book.quantity > 1 ? ' × ' + book.quantity : ''}
                </div>
              </div>
            </div>
          ))}
          <div style={{ font: 'italic 16px/1.4 Georgia,serif', color: '#795630', margin: '4px 12px 0' }}>{caption}</div>
        </div>
      </Section>
    </Section>
  )
}

type BookCoverCardProps = {
  books: EmailBook[]
  title?: string
  caption?: string
}

const COVER_SIZE = 232

export function BookCoverCard({
  books,
  title,
  caption,
}: BookCoverCardProps) {
  if (books.length > 1) {
    return <Shelf books={books} caption={caption ?? 'Your stories are being crafted with love and imagination.'} />
  }
  const book = books[0]
  const coverImageUrl = book?.coverImageUrl
  const shape = bookOutline(coverImageUrl)
  const copies = book?.quantity ?? 1
  caption ??= copies > 1 ? (copies === 2 ? 'Both copies' : 'Your copies') + ' are being crafted\nwith love and imagination.'
    : 'Your child’s story is being crafted\nwith love and imagination.'
  const captionLines = caption.split('\n')
  return (
    <Section className="ym-one" style={styles.outer}>
      <Section style={styles.inner}>
        {coverImageUrl ? (
          <Section className="ym-square" style={{ ...styles.square, ...shape }}>
            <Img
              src={coverImageUrl}
              alt={book.name}
              width={COVER_SIZE}
              height={COVER_SIZE}
              style={{ ...styles.image, ...shape }}
            />
          </Section>
        ) : (
          <Img
            src={emailAsset('cover-placeholder.png')}
            alt="Your book cover will appear here"
            width={COVER_SIZE}
            className="ym-empty" style={styles.placeholderImage}
          />
        )}
        {book && (
          <Text style={styles.title}>
            {title ?? book.name}
            {copies > 1 && <span style={{ fontFamily: emailTheme.num, letterSpacing: 0 }}> × {copies}</span>}
          </Text>
        )}
        <Text style={styles.caption}>
          {captionLines.map((line, i) => (
            <React.Fragment key={i}>
              {i > 0 ? <br /> : null}
              {line}
            </React.Fragment>
          ))}
        </Text>
      </Section>
    </Section>
  )
}

const styles: Record<string, React.CSSProperties> = {
  outer: {
    margin: '26px auto',
    width: '300px',
    maxWidth: '300px',
    border: `1px solid ${emailTheme.frame}`,
    borderRadius: '14px',
    padding: '7px',
    backgroundColor: emailTheme.parchmentShade,
    boxShadow: '0 12px 28px -14px rgba(106, 77, 38, 0.45)',
  },
  inner: {
    border: `1px solid ${emailTheme.frameSoft}`,
    borderRadius: '9px',
    padding: '20px 16px 18px',
    backgroundColor: emailTheme.parchment,
    textAlign: 'center',
  },
  square: {
    margin: '0 auto 16px',
    width: `${COVER_SIZE}px`,
    height: `${COVER_SIZE}px`,
    borderRadius: '8px',
    border: `1px solid ${emailTheme.frameSoft}`,
    backgroundColor: emailTheme.parchmentShade,
    overflow: 'hidden',
    textAlign: 'center',
  },
  image: {
    width: `${COVER_SIZE}px`,
    height: `${COVER_SIZE}px`,
    objectFit: 'cover',
    display: 'block',
    borderRadius: '8px',
  },
  placeholderImage: {
    margin: '0 auto 12px',
    display: 'block',
  },
  title: {
    margin: '0 0 7px',
    color: '#6b4a23',
    fontSize: '15px',
    fontWeight: 700,
    letterSpacing: '1.8px',
    textTransform: 'uppercase',
    textAlign: 'center',
    fontFamily: emailTheme.serif,
  },
  caption: {
    margin: 0,
    color: emailTheme.inkSoft,
    fontSize: '13px',
    lineHeight: 1.6,
    textAlign: 'center',
    fontFamily: emailTheme.serif,
    fontStyle: 'italic',
  },
}
