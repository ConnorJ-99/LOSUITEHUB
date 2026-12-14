import { Fragment } from 'react'
import { Document, Page, Text, View } from '@react-pdf/renderer'
import type { CellKind } from '@/lib/reports/pipelineReport'
import { COLORS } from './blocks'

/** An internal report as tables, already worded (every cell is text). */
export interface ReportView {
  title: string
  /** The company line at the top: name and NMLS. */
  company: string
  /** Dates, loan officer, when it was made. */
  meta: string[]
  sections: { title: string; note: string; columns: { label: string; kind: CellKind; width: number }[]; rows: string[][]; empty: string; totalRow: boolean }[]
}

const right = (kind: CellKind) => (kind === 'text' || kind === 'date' ? ('left' as const) : ('right' as const))

/** A Letter page on its side, flowing on as long as the tables do, with the headings repeated and pages numbered. */
export function ReportPdf({ report: r }: { report: ReportView }) {
  return (
    <Document title={r.title} author={r.company} creator="MPS HQ">
      <Page size="LETTER" orientation="landscape" style={{ paddingTop: 34, paddingBottom: 40, paddingHorizontal: 36, fontFamily: 'Helvetica', fontSize: 8.5, lineHeight: 1.35, color: COLORS.ink }}>
        <View fixed style={{ position: 'absolute', top: 586, left: 36, right: 36, flexDirection: 'row', justifyContent: 'space-between', fontSize: 7, color: COLORS.muted }}>
          <Text>Internal. Contains borrower information.</Text>
          <Text render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} />
        </View>

        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', borderBottomWidth: 2, borderBottomColor: COLORS.navy, paddingBottom: 6, marginBottom: 2 }}>
          <View>
            <Text style={{ fontSize: 8, color: COLORS.muted }}>{r.company}</Text>
            <Text style={{ fontSize: 16, lineHeight: 1.2, fontFamily: 'Helvetica-Bold', color: COLORS.navy }}>{r.title}</Text>
          </View>
          <View style={{ textAlign: 'right', fontSize: 8, color: COLORS.muted }}>
            {r.meta.map((m) => (
              <Text key={m}>{m}</Text>
            ))}
          </View>
        </View>

        {r.sections.map((s) => (
          <Fragment key={s.title}>
            {/* A section starts on a page only with room for its headings and a few rows. */}
            <View style={{ height: 8 }} minPresenceAhead={95} />
            <View>
              <View wrap={false}>
                <Text style={{ fontSize: 11, fontFamily: 'Helvetica-Bold', color: COLORS.navy }}>{s.title}</Text>
                <Text style={{ fontSize: 7.5, color: COLORS.muted, marginBottom: 3 }}>{s.note}</Text>
              </View>
              {s.rows.length === 0 ? (
                <Text>{s.empty}</Text>
              ) : (
                <>
                  <View style={{ flexDirection: 'row', backgroundColor: COLORS.tint, paddingVertical: 3, paddingHorizontal: 5 }} wrap={false} fixed>
                    {s.columns.map((c) => (
                      <Text key={c.label} style={{ flexGrow: c.width, flexBasis: 0, paddingHorizontal: 5, fontFamily: 'Helvetica-Bold', textAlign: right(c.kind) }}>
                        {c.label}
                      </Text>
                    ))}
                  </View>
                  {s.rows.map((row, i) => (
                    <View key={i} wrap={false} style={{ flexDirection: 'row', borderBottomWidth: 0.5, borderBottomColor: COLORS.line, paddingVertical: 2.5, paddingHorizontal: 5, ...(s.totalRow && i === s.rows.length - 1 && { fontFamily: 'Helvetica-Bold' }) }}>
                      {row.map((cell, j) => (
                        <Text key={j} style={{ flexGrow: s.columns[j].width, flexBasis: 0, paddingHorizontal: 5, textAlign: right(s.columns[j].kind) }}>
                          {cell}
                        </Text>
                      ))}
                    </View>
                  ))}
                </>
              )}
            </View>
          </Fragment>
        ))}
      </Page>
    </Document>
  )
}
