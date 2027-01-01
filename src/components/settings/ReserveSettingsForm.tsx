'use client';

import { useState } from 'react';
import { Box, Button, Checkbox, FormControlLabel, TextField, Typography } from '@mui/material';

interface ReserveSettingsFormProps {
  action: (formData: FormData) => void | Promise<void>;
  householdId: string;
  enabled: boolean;
  months: number;
  groups: { id: string; name: string }[];
  selectedGroupIds: string[];
}

export default function ReserveSettingsForm({
  action, householdId, enabled, months, groups, selectedGroupIds,
}: ReserveSettingsFormProps) {
  const [reserveEnabled, setReserveEnabled] = useState(enabled);
  const [selectedGroups, setSelectedGroups] = useState(() => new Set(selectedGroupIds));

  return (
    <Box component="form" action={action} sx={{ display: 'grid', gap: 1.5 }}>
      <input type="hidden" name="householdId" value={householdId} />
      <FormControlLabel control={<Checkbox name="reserveEnabled" checked={reserveEnabled}
        onChange={(event) => setReserveEnabled(event.target.checked)} />} label="Enable protected reserve" />
      <TextField name="reserveMonths" label="Months to protect" type="number" size="small"
        defaultValue={months} inputProps={{ min: 1, max: 120, step: 1 }} sx={{ width: 180 }} />
      <Typography variant="subtitle2">Recurring spending groups to protect</Typography>
      <Box sx={{ display: 'flex', flexWrap: 'wrap' }}>
        {groups.map((group) => (
          <FormControlLabel key={group.id} control={<Checkbox name="reserveGroupId" value={group.id}
            checked={selectedGroups.has(group.id)}
            onChange={(event) => {
              const checked = event.target.checked;
              setSelectedGroups((current) => {
                const next = new Set(current);
                if (checked) next.add(group.id);
                else next.delete(group.id);
                return next;
              });
            }} />} label={group.name} />
        ))}
      </Box>
      <Box><Button type="submit" variant="outlined">Save reserve preferences</Button></Box>
    </Box>
  );
}
