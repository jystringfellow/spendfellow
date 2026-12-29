'use client';

import { useMemo, useRef } from 'react';
import { styled, alpha } from '@mui/material/styles';
import { createComboboxController } from '@ui-sdk/core/combobox';
import { fuzzyScore } from '@ui-sdk/core/text-match';
import AddIcon from '@mui/icons-material/Add';
import CheckIcon from '@mui/icons-material/Check';
import CloseIcon from '@mui/icons-material/Close';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import {
  Combobox,
  ComboboxClear,
  ComboboxContent,
  ComboboxCreate,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxItemIndicator,
  ComboboxItemText,
  ComboboxLabel,
  ComboboxList,
  ComboboxTrigger,
} from '@ui-sdk/react/combobox';

const NEW_GROUP_PREFIX = '__new_budget_group__:';

interface BudgetGroupPickerProps {
  groups: { id: string; name: string }[];
  groupId: string;
  newGroupName: string;
  onChange: (next: { groupId: string; newGroupName: string }) => void;
  label?: string;
  placeholder?: string;
  disabled?: boolean;
  onEnterWhenClosed?: () => void;
}

const Picker = styled('div')(({ theme }) => ({
  width: '100%',
  minWidth: 0,
  fontSize: theme.typography.pxToRem(14),
  color: theme.palette.text.primary,
  '& .budget-group-picker-label': {
    position: 'absolute',
    width: 1,
    height: 1,
    padding: 0,
    overflow: 'hidden',
    clipPath: 'inset(50%)',
    whiteSpace: 'nowrap',
  },
  '& .budget-group-picker-field': {
    display: 'flex',
    alignItems: 'center',
    minHeight: 40,
    border: `1px solid ${theme.palette.text.secondary}`,
    borderRadius: 12,
    '&:focus-within': {
      borderColor: theme.palette.primary.main,
      boxShadow: `0 0 0 1px ${theme.palette.primary.main}`,
    },
    '&:has(input:disabled)': { opacity: 0.5 },
  },
  '& [data-slot="combobox-input"]': {
    width: '100%',
    minWidth: 0,
    padding: '9px 12px',
    border: 0,
    outline: 'none',
    background: 'transparent',
    color: 'inherit',
    font: 'inherit',
    '&::placeholder': { color: theme.palette.text.secondary, opacity: 1 },
  },
  '& [data-slot="combobox-clear"], & [data-slot="combobox-trigger"]': {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    width: 32,
    height: 38,
    border: 0,
    borderRadius: 10,
    background: 'transparent',
    color: theme.palette.text.secondary,
    cursor: 'pointer',
    '&:hover:not(:disabled)': { color: theme.palette.text.primary },
    '&:disabled': { cursor: 'default' },
  },
  '& [data-slot="combobox-trigger"]': {
    width: 36,
  },
  '& [data-slot="combobox-content"]': {
    margin: 0,
    padding: 4,
    width: 'var(--anchor-width)',
    minWidth: 'min(240px, calc(100vw - 32px))',
    maxWidth: 'calc(100vw - 32px)',
    maxHeight: 'min(320px, var(--available-height))',
    overflowY: 'auto',
    overscrollBehavior: 'contain',
    border: `1px solid ${theme.palette.divider}`,
    borderRadius: 12,
    background: theme.palette.background.paper,
    color: theme.palette.text.primary,
    boxShadow: theme.shadows[8],
    font: 'inherit',
  },
  '& [data-slot="combobox-item"], & [data-slot="combobox-create"]': {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    minHeight: 40,
    padding: '8px 12px',
    borderRadius: 8,
    cursor: 'pointer',
    overflowWrap: 'anywhere',
    '&[data-highlighted]': { background: alpha(theme.palette.secondary.main, 0.16) },
    '&[data-selected]': {
      color: theme.palette.mode === 'light' ? theme.palette.primary.dark : theme.palette.primary.main,
      fontWeight: 650,
    },
    '& mark': {
      background: 'transparent',
      color: 'inherit',
      fontWeight: 750,
      textDecoration: 'underline',
      textUnderlineOffset: 2,
    },
  },
  '& [data-slot="combobox-create"]': {
    justifyContent: 'flex-start',
    gap: 8,
    color: theme.palette.mode === 'light' ? theme.palette.primary.dark : theme.palette.primary.main,
    fontWeight: 600,
  },
  '& [data-slot="combobox-item-indicator"]': { display: 'flex', color: theme.palette.primary.main },
  '& [data-slot="combobox-empty"]': { padding: '12px', color: theme.palette.text.secondary },
}));

function normalizeGroupName(value: string): string {
  return value.replace(/\s+/g, ' ').trim().slice(0, 80);
}

export default function BudgetGroupPicker({
  groups,
  groupId,
  newGroupName,
  onChange,
  label = 'Budget group',
  placeholder = 'Budget group (type to search or create…)',
  disabled = false,
  onEnterWhenClosed,
}: BudgetGroupPickerProps) {
  const controller = useMemo(() => createComboboxController<string>(), []);
  const highlightedValueRef = useRef<string | null>(null);
  const trimmedNewGroupName = normalizeGroupName(newGroupName);

  const options = useMemo(() => {
    const existing = groups.map((group) => ({ value: group.id, label: group.name }));
    if (
      !groupId &&
      trimmedNewGroupName &&
      !groups.some((group) => group.name.trim().toLowerCase() === trimmedNewGroupName.toLowerCase())
    ) {
      return [...existing, { value: `${NEW_GROUP_PREFIX}${trimmedNewGroupName}`, label: trimmedNewGroupName }];
    }
    return existing;
  }, [groups, groupId, trimmedNewGroupName]);

  const selectedValue = groupId
    ? groupId
    : trimmedNewGroupName
      ? `${NEW_GROUP_PREFIX}${trimmedNewGroupName}`
      : null;

  function selectNewOrExistingGroup(rawQuery: string) {
    const normalized = normalizeGroupName(rawQuery);
    if (!normalized) {
      return;
    }

    const existing = groups.find(
      (group) => group.name.trim().toLowerCase() === normalized.toLowerCase()
    );
    if (existing) {
      onChange({ groupId: existing.id, newGroupName: '' });
    } else {
      onChange({ groupId: '', newGroupName: normalized });
    }
    controller.close({ reason: 'item-press' });
  }

  return (
    <Picker
      onKeyDownCapture={(event) => {
        if (event.key === 'Escape' && controller.isOpen()) {
          event.stopPropagation();
          controller.close({ reason: 'escape-key', event: event.nativeEvent });
          return;
        }

        if (
          event.key === 'Tab' &&
          !event.shiftKey &&
          controller.isOpen() &&
          controller.getQuery()?.trim()
        ) {
          if (highlightedValueRef.current !== null) {
            controller.setValue(highlightedValueRef.current, {
              reason: 'item-press',
              event: event.nativeEvent,
            });
            controller.close({ reason: 'item-press', event: event.nativeEvent });
          } else {
            selectNewOrExistingGroup(controller.getQuery());
          }
          return;
        }

        if (
          event.key === 'Enter' &&
          !event.metaKey &&
          !event.ctrlKey &&
          !event.shiftKey &&
          !event.altKey &&
          !controller.isOpen() &&
          onEnterWhenClosed
        ) {
          event.preventDefault();
          onEnterWhenClosed();
        }
      }}
    >
      <Combobox<string>
        value={selectedValue}
        controller={controller}
        items={options}
        filter={(item, query) => fuzzyScore(item.label, query)}
        onHighlight={(highlightedValue) => {
          highlightedValueRef.current = highlightedValue;
        }}
        onValueChange={(nextValue, details) => {
          if (nextValue === null) {
            if (details.reason === 'clear-press') {
              onChange({ groupId: '', newGroupName: '' });
              return;
            }
            details.cancel();
            return;
          }
          if (nextValue.startsWith(NEW_GROUP_PREFIX)) {
            onChange({ groupId: '', newGroupName: nextValue.slice(NEW_GROUP_PREFIX.length) });
            return;
          }
          if (!options.some((option) => option.value === nextValue)) {
            details.cancel();
            return;
          }
          onChange({ groupId: nextValue, newGroupName: '' });
        }}
        itemToLabel={(id) =>
          id.startsWith(NEW_GROUP_PREFIX)
            ? id.slice(NEW_GROUP_PREFIX.length)
            : groups.find((group) => group.id === id)?.name ?? id
        }
        disabled={disabled}
        autoHighlight
      >
        <ComboboxLabel className="budget-group-picker-label">{label}</ComboboxLabel>
        <div className="budget-group-picker-field">
          <ComboboxInput
            aria-label={label}
            placeholder={placeholder}
            onFocus={(event) => {
              if (event.currentTarget.value) {
                event.currentTarget.select();
              }
            }}
          />
          <ComboboxClear aria-label={`Clear ${label}`}>
            <CloseIcon fontSize="small" aria-hidden="true" />
          </ComboboxClear>
          <ComboboxTrigger aria-label={`Show options for ${label}`}>
            <ExpandMoreIcon fontSize="small" aria-hidden="true" />
          </ComboboxTrigger>
        </div>
        <ComboboxContent sideOffset={6} align="start" collisionPadding={16}>
          <ComboboxEmpty>Type a name to create a new budget group.</ComboboxEmpty>
          <ComboboxList>
            {(state) => (
              <>
                {(state.items as { value: string; label: string }[]).map((option) => (
                  <ComboboxItem key={option.value} value={option.value} label={option.label}>
                    <ComboboxItemText>
                      {(textState) =>
                        textState.segments.map((segment, index) =>
                          segment.match ? <mark key={index}>{segment.text}</mark> : segment.text
                        )
                      }
                    </ComboboxItemText>
                    <ComboboxItemIndicator>
                      <CheckIcon fontSize="small" aria-hidden="true" />
                    </ComboboxItemIndicator>
                  </ComboboxItem>
                ))}
                <ComboboxCreate
                  minLength={1}
                  onCreate={(query) => {
                    selectNewOrExistingGroup(query);
                  }}
                >
                  {(createState) => (
                    <>
                      <AddIcon fontSize="small" aria-hidden="true" />
                      <span>Create “{normalizeGroupName(createState.query)}”</span>
                    </>
                  )}
                </ComboboxCreate>
              </>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    </Picker>
  );
}
