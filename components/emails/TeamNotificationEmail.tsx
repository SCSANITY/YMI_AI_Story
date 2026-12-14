import * as React from 'react'
import { Body, Head, Html, Img, Preview } from '@react-email/components'
import { emailAsset, emailButtons, emailTheme } from './EmailLayout'
import { money, teamSubject, type Detail, type TeamMessage } from '@/lib/team-notification'

const font = '"Segoe UI",Arial,"Noto Sans HK","Microsoft JhengHei",sans-serif'
const table = { width: '100%', borderSpacing: 0, tableLayout: 'fixed' } as const
const line = '1px solid #ebddc7'
const right = { textAlign: 'right', verticalAlign: 'middle' } as const
const css = `
  .tn td {padding:0}
  @media only screen and (max-width:660px) {
    .tn {font-size:14px!important;padding:3px!important}
    .tn-outer {padding:8px 7px!important}
    .tn-logo {width:57px!important}
    .tn-time {font-size:12px!important}
    .tn-id {font-size:14px!important}
    .tn-header {padding:18px 18px 20px!important}
    .tn-title {font-size:24px!important}
    .tn-title-row {margin-top:18px!important}
    .tn-sum {margin-top:15px!important}
    .tn-amount {font-size:26px!important}
    .tn-code,.tn-h {font-size:16px!important}
    .tn-link {min-width:96px!important;padding:11px 8px!important;font-size:14px!important}
    .tn-section {margin:21px 18px 0!important}
    .tn-book {font-size:15px!important}
    .tn-status {padding:12px!important;font-size:13px!important}
  }
  @media only screen and (max-width:370px) {
    .tn-amount {font-size:22px!important}
    .tn-code {font-size:14px!important}
    .tn-time {font-size:11px!important}
  }
`

function Details({ rows }: { rows: Detail[] }) {
  return (
    <table role="presentation" style={table}>
      <tbody>
        {rows.map(({ label, value, note, total }, i) => {
          const style = {
            padding: total ? '10px 0 4px' : '4px 0',
            borderTop: total ? line : undefined,
            fontWeight: total ? 700 : 500,
            overflowWrap: 'anywhere',
          } as const
          return (
            <tr key={i}>
              <td style={{ ...style, width: '36%', color: total ? '#4a3826' : '#785e43' }}>
                {label}
                {note && (
                  <div
                    style={{
                      fontSize: 13,
                      color: '#92520d',
                      fontWeight: 600,
                      wordBreak: 'break-word',
                      overflowWrap: 'anywhere',
                    }}
                  >
                    {note}
                  </div>
                )}
              </td>
              <td style={{ ...style, ...right }}>{value}</td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

function Block({
  title,
  children,
  status,
  last,
}: {
  title: string
  children: React.ReactNode
  status?: boolean
  last?: boolean
}) {
  return (
    <div
      className={'tn-section' + (status ? ' tn-status' : '')}
      style={{
        margin: '25px 36px 0',
        ...(last ? { padding: '21px 0 26px', borderTop: line } : {}),
        ...(status
          ? { backgroundColor: '#fbf6eb', borderRadius: 10, padding: '15px 18px', fontSize: 14 }
          : {}),
      }}
    >
      <h2
        className="tn-h"
        style={{ margin: '0 0 9px', color: '#955510', fontSize: status ? 15 : 17, lineHeight: 1.4 }}
      >
        {title}
      </h2>
      {children}
    </div>
  )
}

export function TeamNotificationEmail({ message: m }: { message: TeamMessage }) {
  const changed = m.books.find((b) => b.upgraded)
  const count = m.books.reduce((sum, b) => sum + b.quantity, 0)
  const singleEdition = m.books.every((b) => b.edition === m.books[0].edition)
  const [code, amount] = money(m.amount).split(' ')
  return (
    <Html lang="zh-Hant-HK">
      <Head>
        <style>{css}</style>
      </Head>
      <Preview>{teamSubject(m)}</Preview>
      <Body style={{ margin: 0, backgroundColor: '#f6f2ea', color: emailTheme.inkDark, fontFamily: font }}>
        <div className="tn-outer" style={{ padding: '22px 0 18px' }}>
          <div
            className="tn"
            style={{
              maxWidth: 626,
              margin: '0 auto',
              padding: 6,
              fontSize: 15,
              lineHeight: 1.55,
              fontVariantNumeric: 'lining-nums tabular-nums',
              border: '1px solid #eac888',
              borderRadius: 19,
              backgroundColor: '#fffdf7',
            }}
          >
            <div
              style={{
                backgroundColor: '#fffefa',
                border: '1px solid #f3dfb9',
                borderRadius: 13,
                overflow: 'hidden',
              }}
            >
              <div
                className="tn-header"
                style={{
                  padding: '24px 36px 26px',
                  borderBottom: line,
                  backgroundColor: '#fff8e9',
                  backgroundImage: 'linear-gradient(115deg,#fffaf0,#fff3d9)',
                }}
              >
                <table role="presentation" style={table}>
                  <tbody>
                    <tr>
                      <td style={{ width: '26%' }}>
                        <Img
                          className="tn-logo"
                          src={emailAsset('logo-full.png')}
                          alt="YMI Story"
                          width="73"
                        />
                      </td>
                      <td className="tn-time" style={{ ...right, color: '#765b3d', fontSize: 13 }}>
                        <b
                          className="tn-id"
                          style={{ display: 'block', color: '#58442e', fontSize: 16, letterSpacing: '.03em' }}
                        >
                          #{m.displayId}
                        </b>
                        {m.time}
                      </td>
                    </tr>
                  </tbody>
                </table>
                <table role="presentation" className="tn-title-row" style={{ ...table, marginTop: 23 }}>
                  <tbody>
                    <tr>
                      <td>
                        <h1
                          className="tn-title"
                          style={{
                            fontFamily: '"Noto Serif HK","Noto Serif TC","Microsoft JhengHei",serif',
                            fontSize: 28,
                            lineHeight: 1.35,
                            margin: 0,
                            letterSpacing: '.025em',
                          }}
                        >
                          {changed ? '書本升級成功' : '收到新訂單'}
                        </h1>
                      </td>
                      <td style={{ ...right, width: 80 }}>
                        <b
                          style={{
                            display: 'inline-block',
                            fontSize: 14,
                            lineHeight: '26px',
                            color: '#19684f',
                            backgroundColor: '#e0f2e6',
                            borderRadius: 20,
                            padding: '1px 14px',
                          }}
                        >
                          Paid
                        </b>
                      </td>
                    </tr>
                  </tbody>
                </table>
                <div style={{ marginTop: 8, color: '#62482b' }}>
                  {changed ? (
                    <>
                      <strong>{changed.title}</strong> 已由 Hardcover 升級至{' '}
                      <strong style={{ whiteSpace: 'nowrap' }}>Signature Voice</strong>。
                    </>
                  ) : (
                    <>
                      顧客已付款，共訂購{' '}
                      <strong>
                        {count} 本{singleEdition ? ' ' + m.books[0].edition : '書'}
                      </strong>
                      。
                    </>
                  )}
                </div>
                <table role="presentation" className="tn-sum" style={{ ...table, marginTop: 20 }}>
                  <tbody>
                    <tr>
                      <td style={{ width: '56%' }}>
                        <div style={{ fontSize: 13, color: '#775839' }}>
                          {changed ? '本次升級款' : '訂單實付'}
                        </div>
                        <strong
                          className="tn-amount"
                          style={{
                            fontSize: 32,
                            lineHeight: 1.28,
                            color: '#94430e',
                            letterSpacing: '-.02em',
                          }}
                        >
                          <span className="tn-code" style={{ fontSize: 19, letterSpacing: 0 }}>
                            {changed && '+ '}
                            {code}
                          </span>{' '}
                          {amount}
                        </strong>
                      </td>
                      <td style={right}>
                        <a
                          className="tn-link"
                          href={m.orderUrl}
                          style={{
                            ...emailButtons.primary,
                            fontFamily: font,
                            padding: '12px 23px',
                            fontSize: 15,
                            lineHeight: '22px',
                            color: '#412404',
                            textAlign: 'center',
                            minWidth: 68,
                            backgroundImage: 'linear-gradient(95deg,#ffb52c,#ff8a22)',
                          }}
                        >
                          查看訂單
                        </a>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <Block title={(changed ? '升級後的訂單' : '訂單明細') + ' · ' + count + ' 本'}>
                <table role="presentation" style={table}>
                  <tbody>
                    {m.books.map((b, i) => {
                      const cell = { padding: '9px 0', borderTop: i ? line : undefined }
                      return (
                        <tr key={i}>
                          <td style={cell}>
                            <b
                              className="tn-book"
                              style={{
                                display: 'block',
                                fontSize: 16,
                                lineHeight: 1.35,
                                overflowWrap: 'anywhere',
                              }}
                            >
                              {b.title}
                            </b>
                            <div style={{ fontSize: 14, color: '#795d3d', marginTop: 3 }}>
                              {b.edition} × {b.quantity}
                            </div>
                          </td>
                          <td style={{ ...cell, ...right, width: '33%' }}>
                            {b.upgraded ? (
                              <b
                                style={{
                                  display: 'inline-block',
                                  backgroundColor: '#ffefcd',
                                  color: '#8d490c',
                                  fontSize: 12,
                                  padding: '3px 8px',
                                  borderRadius: 6,
                                }}
                              >
                                本次升級
                              </b>
                            ) : changed ? (
                              '未變更'
                            ) : (
                              <b>{b.price}</b>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </Block>
              {changed && m.production && (
                <Block title={changed.title + ' 製作進度'} status>
                  <Details rows={m.production} />
                </Block>
              )}
              <Block title="付款明細">
                <Details rows={m.payment} />
              </Block>
              <Block title="顧客與配送" last>
                <Details rows={m.contact} />
              </Block>
            </div>
          </div>
          <div style={{ textAlign: 'center', color: '#766046', fontSize: 12, marginTop: 15 }}>
            YMI Story 團隊內部通知 · 含顧客資料，請勿轉寄
          </div>
        </div>
      </Body>
    </Html>
  )
}
