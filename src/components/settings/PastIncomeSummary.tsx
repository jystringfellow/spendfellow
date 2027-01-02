import { Box, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material';
import { formatCurrency } from '@/lib/money';
import type { IncomeSourceTotal } from '@/lib/pastIncome';

interface PastIncomeSummaryProps {
  year: number;
  totals: IncomeSourceTotal[];
  sources: { id: string; name: string }[];
  recordedMonths: number[];
}

export default function PastIncomeSummary({ year, totals, sources, recordedMonths }: PastIncomeSummaryProps) {
  const sourceNames = new Map(sources.map((source) => [source.id, source.name]));
  const months = recordedMonths.length;
  return (
    <>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1, mb: 2 }}>
        Totals include deposits labeled with a payer. The average uses months with posted bank activity;
        those months may have incomplete history. Imported spreadsheet entries are not included.
      </Typography>
      {totals.length ? (
        <TableContainer>
          <Table size="small" aria-label="income by payer">
            <TableHead><TableRow><TableCell>Paid by</TableCell><TableCell align="right">Deposits</TableCell><TableCell align="right">Total</TableCell><TableCell align="right">Average over {months} recorded {months === 1 ? 'month' : 'months'}</TableCell></TableRow></TableHead>
            <TableBody>
              {totals.map((total) => (
                <TableRow key={total.sourceId}>
                  <TableCell>
                    <Box component="a" href={`/transactions?incomeSourceId=${encodeURIComponent(total.sourceId)}&from=${year}-01-01&to=${year}-12-31`}
                      sx={{ color: 'inherit' }}>{sourceNames.get(total.sourceId)}</Box>
                  </TableCell>
                  <TableCell align="right">{total.count}</TableCell>
                  <TableCell align="right">{formatCurrency(total.totalCents)}</TableCell>
                  <TableCell align="right">{months ? formatCurrency(Math.round(total.totalCents / months)) : '—'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      ) : <Typography variant="body2">No payers recorded yet.</Typography>}
    </>
  );
}
