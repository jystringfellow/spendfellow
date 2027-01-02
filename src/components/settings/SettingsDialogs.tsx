'use client';

import { startTransition, useState } from 'react';
import type { ReactNode } from 'react';
import {
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  IconButton,
  Menu,
  MenuItem,
  TextField,
  Typography,
} from '@mui/material';
import {
  Add as AddIcon,
  DeleteOutline as DeleteIcon,
  Edit as EditIcon,
  MoreVert as MoreVertIcon,
} from '@mui/icons-material';
import { centsToDollars } from '@/lib/money';
import { monthOptions } from '@/lib/constantPeriods';
import { getPlanningBehavior } from '@/lib/budgetPlanning';
import type { Category, RecurringFrequency, RecurringPlanningRole, RecurringValue, Tag } from '@/types/database';

type ServerAction = (formData: FormData) => void | Promise<void>;
type CategoryOption = Pick<Category, 'id' | 'name'>;
type GroupOption = Pick<Category, 'id' | 'name' | 'target_percent' | 'planning_behavior' | 'group_key' | 'is_income'>;
type FixedOption = Pick<RecurringValue, 'id' | 'name'>;
type DialogRenderer = (closeDialog: () => void) => ReactNode;

const dialogContentSx = { display: 'grid', gap: 2, pt: '20px !important' };

function closeAfterSubmit(closeDialog: () => void) {
  window.setTimeout(closeDialog, 0);
}

interface DialogButtonProps {
  mode: 'add';
  label: string;
  children: DialogRenderer;
}

function SettingsDialogButton({ mode, label, children }: DialogButtonProps) {
  const [open, setOpen] = useState(false);

  return (
    <>
      {mode === 'add' ? (
        <Button variant="outlined" startIcon={<AddIcon />} onClick={() => setOpen(true)}>
          {label}
        </Button>
      ) : null}
      <Dialog open={open} onClose={() => setOpen(false)} maxWidth="sm" fullWidth>
        {children(() => setOpen(false))}
      </Dialog>
    </>
  );
}

interface RowActionsMenuProps {
  label: string;
  editDialog: DialogRenderer;
  deleteDialog?: DialogRenderer;
  extraItem?: { label: string; onClick: () => void; disabled?: boolean };
}

function RowActionsMenu({ label, editDialog, deleteDialog, extraItem }: RowActionsMenuProps) {
  const [menuAnchor, setMenuAnchor] = useState<null | HTMLElement>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  function closeMenu() {
    setMenuAnchor(null);
  }

  return (
    <>
      <IconButton size="small" aria-label={label} onClick={(event) => setMenuAnchor(event.currentTarget)}>
        <MoreVertIcon fontSize="inherit" />
      </IconButton>
      <Menu anchorEl={menuAnchor} open={Boolean(menuAnchor)} onClose={closeMenu}>
        <MenuItem
          onClick={() => {
            closeMenu();
            setEditOpen(true);
          }}
        >
          <EditIcon fontSize="small" sx={{ mr: 1 }} />
          Edit
        </MenuItem>
        {extraItem ? (
          <MenuItem disabled={extraItem.disabled} onClick={() => { closeMenu(); extraItem.onClick(); }}>{extraItem.label}</MenuItem>
        ) : null}
        {deleteDialog ? (
          <MenuItem
            onClick={() => {
              closeMenu();
              setDeleteOpen(true);
            }}
          >
            <DeleteIcon fontSize="small" sx={{ mr: 1 }} />
            Delete
          </MenuItem>
        ) : null}
      </Menu>
      <Dialog open={editOpen} onClose={() => setEditOpen(false)} maxWidth="sm" fullWidth>
        {editDialog(() => setEditOpen(false))}
      </Dialog>
      {deleteDialog ? (
        <Dialog open={deleteOpen} onClose={() => setDeleteOpen(false)} maxWidth="xs" fullWidth>
          {deleteDialog(() => setDeleteOpen(false))}
        </Dialog>
      ) : null}
    </>
  );
}

interface DeleteConfirmationDialogProps {
  action: ServerAction;
  closeDialog: () => void;
  title: string;
  itemName: string;
  hiddenFields: Record<string, string>;
}

function DeleteConfirmationDialog({ action, closeDialog, title, itemName, hiddenFields }: DeleteConfirmationDialogProps) {
  return (
    <Box component="form" action={action} onSubmit={() => closeAfterSubmit(closeDialog)}>
      <DialogTitle>{title}</DialogTitle>
      <DialogContent>
        <Typography>
          Delete <strong>{itemName}</strong>? This cannot be undone.
        </Typography>
      </DialogContent>
      <DialogActions>
        {Object.entries(hiddenFields).map(([name, value]) => (
          <input key={name} type="hidden" name={name} value={value} />
        ))}
        <Button type="submit" color="error" variant="contained">
          Delete
        </Button>
      </DialogActions>
    </Box>
  );
}

interface GroupTargetDialogButtonProps {
  action: ServerAction;
  householdId: string;
  group: GroupOption;
}

export function GroupTargetDialogButton({ action, householdId, group }: GroupTargetDialogButtonProps) {
  const renderForm = (closeDialog: () => void) => (
    <Box component="form" action={action} onSubmit={() => closeAfterSubmit(closeDialog)}>
      <DialogTitle>Edit Budget Group</DialogTitle>
      <DialogContent sx={dialogContentSx}>
        <input type="hidden" name="householdId" value={householdId} />
        <input type="hidden" name="categoryId" value={group.id} />
        <TextField value={group.name} label="Group" size="small" disabled />
        <TextField
          select
          name="planningBehavior"
          label="Planning behavior"
          size="small"
          defaultValue={getPlanningBehavior(group)}
          helperText="Tracking-only groups are excluded from recurring budgets."
        >
          <MenuItem value="recurring">Recurring spending</MenuItem>
          <MenuItem value="savings">Savings commitment</MenuItem>
          <MenuItem value="tracking">Track spending only</MenuItem>
        </TextField>
        <TextField
          name="targetPercent"
          label="Target percent of income"
          size="small"
          type="number"
          defaultValue={group.target_percent ?? ''}
          inputProps={{ min: 0, max: 100, step: 0.01 }}
        />
      </DialogContent>
      <DialogActions>
        <Button type="submit" variant="contained">
          Save
        </Button>
      </DialogActions>
    </Box>
  );

  return <RowActionsMenu label={`Actions for ${group.name}`} editDialog={renderForm} />;
}

interface CategoryDialogButtonProps {
  mode: 'add' | 'edit';
  action: ServerAction;
  deleteAction?: ServerAction;
  householdId: string;
  year: number;
  startMonth: number;
  groups: GroupOption[];
  category?: Pick<
    Category,
    'id' | 'name' | 'parent_category_id' | 'rollover_enabled' | 'rollover_start_date'
  > & { amount_cents: number };
}

export function CategoryDialogButton({
  mode,
  action,
  deleteAction,
  householdId,
  year,
  startMonth,
  groups,
  category,
}: CategoryDialogButtonProps) {
  const renderForm = (closeDialog: () => void) => (
    <Box component="form" action={action} onSubmit={() => closeAfterSubmit(closeDialog)}>
      <DialogTitle>{mode === 'edit' ? 'Edit Category' : 'Add Category'}</DialogTitle>
      <DialogContent sx={dialogContentSx}>
        <input type="hidden" name="householdId" value={householdId} />
        <input type="hidden" name="year" value={year} />
        {category ? <input type="hidden" name="categoryId" value={category.id} /> : null}
        <TextField name="name" label="Name" size="small" defaultValue={category?.name ?? ''} required />
        <TextField
          select
          name="parentCategoryId"
          label="Group"
          size="small"
          defaultValue={category?.parent_category_id ?? groups[0]?.id ?? ''}
          required
        >
          {groups.map((group) => (
            <MenuItem key={group.id} value={group.id}>
              {group.name}
            </MenuItem>
          ))}
        </TextField>
        <TextField
          name="amount"
          label="Monthly budget (for recurring groups)"
          size="small"
          defaultValue={centsToDollars(category?.amount_cents ?? 0).toFixed(2)}
          inputProps={{ inputMode: 'decimal' }}
          required
        />
        <FormControlLabel
          control={
            <Checkbox
              name="rolloverEnabled"
              size="small"
              defaultChecked={category?.rollover_enabled ?? false}
            />
          }
          label="Carry unused balance forward month to month"
        />
        <TextField
          name="rolloverStartDate"
          label="Rollover starts"
          type="date"
          size="small"
          defaultValue={
            category?.rollover_start_date ??
            `${year}-${String(startMonth).padStart(2, '0')}-01`
          }
          InputLabelProps={{ shrink: true }}
        />
        <TextField
          select
          name="startMonth"
          label="Effective from"
          size="small"
          defaultValue={startMonth}
          helperText="Replaces later monthly budget values for this category."
        >
          {monthOptions.map((month) => (
            <MenuItem key={month.value} value={month.value}>
              {month.label}
            </MenuItem>
          ))}
        </TextField>
      </DialogContent>
      <DialogActions>
        <Button type="submit" variant="contained">
          Save
        </Button>
      </DialogActions>
    </Box>
  );

  if (mode === 'edit' && category && deleteAction) {
    return (
      <RowActionsMenu
        label={`Actions for ${category.name}`}
        editDialog={renderForm}
        deleteDialog={(closeDialog) => (
          <DeleteConfirmationDialog
            action={deleteAction}
            closeDialog={closeDialog}
            title="Delete Category"
            itemName={category.name}
            hiddenFields={{ householdId, categoryId: category.id }}
          />
        )}
      />
    );
  }

  return (
    <SettingsDialogButton mode="add" label="Add category">
      {renderForm}
    </SettingsDialogButton>
  );
}

interface RecurringValueDialogButtonProps {
  mode: 'add' | 'edit';
  action: ServerAction;
  deleteAction?: ServerAction;
  householdId: string;
  year: number;
  startMonth: number;
  categories: CategoryOption[];
  planning?: boolean;
  endAction?: ServerAction;
  ended?: boolean;
  value?: Pick<RecurringValue, 'id' | 'name' | 'category_id' | 'billing_frequency' | 'ended_month' | 'ended_intervals'> & {
    effective_bill_amount_cents: number;
    effective_billing_frequency: RecurringFrequency;
    planning_role: RecurringPlanningRole;
    include_in_baseline: boolean;
    estimate_specified: boolean;
  };
}

export function RecurringValueDialogButton({
  mode,
  action,
  deleteAction,
  householdId,
  year,
  startMonth,
  categories,
  planning = false,
  value,
  endAction,
  ended = false,
}: RecurringValueDialogButtonProps) {
  const [planningRole, setPlanningRole] = useState<RecurringPlanningRole>(value?.planning_role ?? 'none');
  const [frequency, setFrequency] = useState<RecurringFrequency>(value?.effective_billing_frequency ?? 'monthly');
  const [amount, setAmount] = useState(
    value?.planning_role === 'variable_income' && !value.estimate_specified
      ? ''
      : centsToDollars(value?.effective_bill_amount_cents ?? 0).toFixed(2)
  );
  const renderForm = (closeDialog: () => void) => (
    <Box component="form" action={action} onSubmit={() => closeAfterSubmit(closeDialog)}>
      <DialogTitle>{planning ? (mode === 'edit' ? 'Edit Planning Assumption' : 'Add Planning Assumption') : (mode === 'edit' ? 'Edit Recurring Item' : 'Add Recurring Item')}</DialogTitle>
      <DialogContent sx={dialogContentSx}>
        <input type="hidden" name="householdId" value={householdId} />
        <input type="hidden" name="year" value={year} />
        {value ? <input type="hidden" name="recurringValueId" value={value.id} /> : null}
        <TextField name="name" label="Name" size="small" defaultValue={value?.name ?? ''} required />
        <TextField
          select
          name="categoryId"
          label="Category (optional)"
          size="small"
          defaultValue={value?.category_id ?? ''}
        >
          <MenuItem value="">None</MenuItem>
          {categories.map((category) => (
            <MenuItem key={category.id} value={category.id}>
              {category.name}
            </MenuItem>
          ))}
        </TextField>
        {planning ? <TextField select name="planningRole" label="Use in financial plan" size="small" value={planningRole}
          onChange={(event) => {
            const nextRole = event.target.value as RecurringPlanningRole;
            if ((nextRole === 'variable_income') !== (planningRole === 'variable_income')) setAmount('');
            if (nextRole === 'variable_income') setFrequency('yearly');
            setPlanningRole(nextRole);
          }}>
          <MenuItem value="none">Not used in income or savings planning</MenuItem>
          <MenuItem value="regular_income">Regular income</MenuItem>
          <MenuItem value="variable_income">Variable income estimate</MenuItem>
          <MenuItem value="savings">Planned cash savings</MenuItem>
        </TextField> : <input type="hidden" name="planningRole" value="none" />}
        {planning && planningRole === 'regular_income' ? (
          <FormControlLabel control={<Checkbox name="includeInBaseline" defaultChecked={value?.include_in_baseline ?? false} />}
            label="Count as core income" />
        ) : null}
        <TextField select name="billingFrequency" label="Frequency" size="small" value={frequency}
          onChange={(event) => setFrequency(event.target.value as RecurringFrequency)}>
          <MenuItem value="weekly" disabled={planningRole === 'variable_income'}>Weekly</MenuItem>
          <MenuItem value="biweekly" disabled={planningRole === 'variable_income'}>Biweekly</MenuItem>
          <MenuItem value="twice_monthly" disabled={planningRole === 'variable_income'}>Twice monthly</MenuItem>
          <MenuItem value="monthly" disabled={planningRole === 'variable_income'}>Monthly</MenuItem>
          <MenuItem value="every_two_months" disabled={planningRole === 'variable_income'}>Every 2 months</MenuItem>
          <MenuItem value="quarterly" disabled={planningRole === 'variable_income'}>Quarterly</MenuItem>
          <MenuItem value="semiannual" disabled={planningRole === 'variable_income'}>Every 6 months</MenuItem>
          <MenuItem value="yearly">Yearly</MenuItem>
        </TextField>
        <TextField
          name="amount"
          label={planningRole === 'variable_income' ? 'Annual net estimate (optional)' : 'Amount per occurrence'}
          size="small"
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
          inputProps={{ inputMode: 'decimal' }}
          required={planningRole !== 'variable_income'}
        />
        <TextField select name="startMonth" label="Effective from" size="small" defaultValue={startMonth}>
          {monthOptions.map((month) => (
            <MenuItem key={month.value} value={month.value}>
              {month.label}
            </MenuItem>
          ))}
        </TextField>
      </DialogContent>
      <DialogActions>
        <Button type="submit" variant="contained">
          Save
        </Button>
      </DialogActions>
    </Box>
  );

  if (mode === 'edit' && value) {
    const effectiveDate = `${year}-${String(startMonth).padStart(2, '0')}-01`;
    const earliestDate = ended ? value.ended_month : value.ended_intervals?.at(-1)?.resumed_month;
    const tooEarly = Boolean(earliestDate && effectiveDate < earliestDate);
    return (
      <RowActionsMenu
        label={`Actions for ${value.name}`}
        editDialog={renderForm}
        extraItem={endAction ? {
          label: tooEarly
            ? `Select ${monthOptions.find((option) => option.value === Number(earliestDate!.slice(5, 7)))?.label} ${earliestDate!.slice(0, 4)} or later`
            : `${ended ? 'Resume' : 'End'} from ${monthOptions.find((option) => option.value === startMonth)?.label} ${year}`,
          disabled: tooEarly,
          onClick: () => {
            const data = new FormData();
            data.set('householdId', householdId);
            data.set('recurringValueId', value.id);
            data.set('year', String(year));
            data.set('startMonth', String(startMonth));
            data.set('ended', String(!ended));
            startTransition(async () => { await endAction(data); });
          },
        } : undefined}
        deleteDialog={deleteAction ? (closeDialog) => (
          <DeleteConfirmationDialog
            action={deleteAction}
            closeDialog={closeDialog}
            title="Delete Recurring Item"
            itemName={value.name}
            hiddenFields={{ householdId, recurringValueId: value.id }}
          />
        ) : undefined}
      />
    );
  }

  return (
    <SettingsDialogButton mode="add" label={planning ? 'Add assumption' : 'Add recurring'}>
      {renderForm}
    </SettingsDialogButton>
  );
}

interface FormulaDialogButtonProps {
  mode: 'add' | 'edit';
  action: ServerAction;
  deleteAction?: ServerAction;
  householdId: string;
  categories: CategoryOption[];
  fixedOptions: FixedOption[];
  value?: Pick<RecurringValue, 'id' | 'name' | 'category_id' | 'formula_operator'> & {
    dependencies: FixedOption[];
  };
}

export function FormulaDialogButton({
  mode,
  action,
  deleteAction,
  householdId,
  categories,
  fixedOptions,
  value,
}: FormulaDialogButtonProps) {
  const dependencyIds = new Set(value?.dependencies.map((dependency) => dependency.id) ?? []);
  const renderForm = (closeDialog: () => void) => (
    <Box component="form" action={action} onSubmit={() => closeAfterSubmit(closeDialog)}>
      <DialogTitle>{mode === 'edit' ? 'Edit Formula' : 'Add Formula'}</DialogTitle>
      <DialogContent sx={dialogContentSx}>
        <input type="hidden" name="householdId" value={householdId} />
        {value ? <input type="hidden" name="recurringValueId" value={value.id} /> : null}
        <TextField name="name" label="Name" size="small" defaultValue={value?.name ?? ''} required />
        <TextField
          select
          name="categoryId"
          label="Category"
          size="small"
          defaultValue={value?.category_id ?? categories[0]?.id ?? ''}
          required
        >
          {categories.map((category) => (
            <MenuItem key={category.id} value={category.id}>
              {category.name}
            </MenuItem>
          ))}
        </TextField>
        <TextField select name="formulaOperator" label="Operator" size="small" defaultValue={value?.formula_operator ?? 'negative_sum'}>
          <MenuItem value="sum">Sum</MenuItem>
          <MenuItem value="negative_sum">Negative sum</MenuItem>
        </TextField>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 0.5 }}>
          {fixedOptions.map((option) => (
            <FormControlLabel
              key={option.id}
              control={<Checkbox name="dependencyIds" value={option.id} size="small" defaultChecked={dependencyIds.has(option.id)} />}
              label={option.name}
            />
          ))}
        </Box>
      </DialogContent>
      <DialogActions>
        <Button type="submit" variant="contained">
          Save
        </Button>
      </DialogActions>
    </Box>
  );

  if (mode === 'edit' && value && deleteAction) {
    return (
      <RowActionsMenu
        label={`Actions for ${value.name}`}
        editDialog={renderForm}
        deleteDialog={(closeDialog) => (
          <DeleteConfirmationDialog
            action={deleteAction}
            closeDialog={closeDialog}
            title="Delete Formula"
            itemName={value.name}
            hiddenFields={{ householdId, recurringValueId: value.id }}
          />
        )}
      />
    );
  }

  return (
    <SettingsDialogButton mode="add" label="Add formula">
      {renderForm}
    </SettingsDialogButton>
  );
}

interface TagDialogButtonProps {
  mode: 'add' | 'edit';
  action: ServerAction;
  deleteAction?: ServerAction;
  householdId: string;
  tag?: Pick<Tag, 'id' | 'name' | 'color'>;
}

function parseRgbToHex(color: string): string | null {
  const match = color.match(/^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i);

  if (!match) {
    return null;
  }

  const values = match.slice(1).map((value) => Number(value));
  if (values.some((value) => !Number.isInteger(value) || value < 0 || value > 255)) {
    return null;
  }

  return `#${values.map((value) => value.toString(16).padStart(2, '0')).join('')}`;
}

function getPickerColor(color: string): string {
  if (/^#[0-9a-fA-F]{6}$/.test(color)) {
    return color;
  }

  return parseRgbToHex(color) ?? '#9900ff';
}

function TagColorPicker({ color }: { color: string | null | undefined }) {
  const [useColor, setUseColor] = useState(Boolean(color));
  const [selectedColor, setSelectedColor] = useState(color ?? '#9900ff');

  return (
    <Box sx={{ display: 'grid', gap: 1 }}>
      <FormControlLabel
        control={<Checkbox checked={useColor} onChange={(event) => setUseColor(event.target.checked)} size="small" />}
        label="Use font color override"
      />
      {useColor ? (
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '120px 1fr' }, gap: 1.5, alignItems: 'center' }}>
          <TextField
            label="Pick color"
            type="color"
            size="small"
            value={getPickerColor(selectedColor)}
            onChange={(event) => setSelectedColor(event.target.value)}
            InputLabelProps={{ shrink: true }}
          />
          <TextField
            name="color"
            label="Hex or RGB"
            size="small"
            value={selectedColor}
            onChange={(event) => setSelectedColor(event.target.value)}
            placeholder="#9900ff or rgb(153, 0, 255)"
            inputProps={{
              pattern: '#[0-9a-fA-F]{6}|rgb\\(\\s*\\d{1,3}\\s*,\\s*\\d{1,3}\\s*,\\s*\\d{1,3}\\s*\\)',
            }}
            helperText="Use #9900ff or rgb(153, 0, 255)."
          />
        </Box>
      ) : null}
    </Box>
  );
}

export function TagDialogButton({ mode, action, deleteAction, householdId, tag }: TagDialogButtonProps) {
  const renderForm = (closeDialog: () => void) => (
    <Box component="form" action={action} onSubmit={() => closeAfterSubmit(closeDialog)}>
      <DialogTitle>{mode === 'edit' ? 'Edit Tag' : 'Add Tag'}</DialogTitle>
      <DialogContent sx={dialogContentSx}>
        <input type="hidden" name="householdId" value={householdId} />
        {tag ? <input type="hidden" name="tagId" value={tag.id} /> : null}
        <TextField name="name" label="Name" size="small" defaultValue={tag?.name ?? ''} required />
        <TagColorPicker color={tag?.color} />
      </DialogContent>
      <DialogActions>
        <Button type="submit" variant="contained">
          Save
        </Button>
      </DialogActions>
    </Box>
  );

  if (mode === 'edit' && tag && deleteAction) {
    return (
      <RowActionsMenu
        label={`Actions for ${tag.name}`}
        editDialog={renderForm}
        deleteDialog={(closeDialog) => (
          <DeleteConfirmationDialog
            action={deleteAction}
            closeDialog={closeDialog}
            title="Delete Tag"
            itemName={tag.name}
            hiddenFields={{ householdId, tagId: tag.id }}
          />
        )}
      />
    );
  }

  return (
    <SettingsDialogButton mode="add" label="Add tag">
      {renderForm}
    </SettingsDialogButton>
  );
}
