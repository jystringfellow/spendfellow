'use client';

import { createContext, ReactNode, useContext, useId, useEffect, useMemo, useState } from 'react';
import {
  Box,
  Button,
  Collapse,
  Chip,
  Divider,
  IconButton,
  Paper,
  Stack,
  Tooltip,
  Typography,
} from '@mui/material';
import ExpandLessIcon from '@mui/icons-material/ExpandLess';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';

interface CollapseContextValue {
  expandSignal: number;
  collapseSignal: number;
}

const CollapseContext = createContext<CollapseContextValue | null>(null);

export function LinkedInstitutionCollapseProvider({
  header,
  children,
}: {
  header?: ReactNode;
  children: ReactNode;
}) {
  const [expandSignal, setExpandSignal] = useState(0);
  const [collapseSignal, setCollapseSignal] = useState(0);
  const value = useMemo(() => ({ expandSignal, collapseSignal }), [expandSignal, collapseSignal]);

  return (
    <CollapseContext.Provider value={value}>
      <Stack spacing={2}>
        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          spacing={1.5}
          justifyContent={header ? 'space-between' : 'flex-end'}
          alignItems={{ xs: 'flex-start', sm: 'flex-end' }}
        >
          {header ? <Box sx={{ minWidth: 0 }}>{header}</Box> : null}
          <Stack direction="row" spacing={1} sx={{ flexShrink: 0 }}>
            <Button size="small" variant="text" onClick={() => setExpandSignal((signal) => signal + 1)}>
              Expand all
            </Button>
            <Button size="small" variant="text" onClick={() => setCollapseSignal((signal) => signal + 1)}>
              Collapse all
            </Button>
          </Stack>
        </Stack>
        {children}
      </Stack>
    </CollapseContext.Provider>
  );
}

interface LinkedInstitutionCardProps {
  orderId?: string;
  title: string;
  info: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
  summary?: string;
  status?: string;
  lastSynced?: string;
}

export function LinkedInstitutionCard({
  title,
  info,
  actions,
  children,
  defaultOpen = true,
  summary,
  status,
  lastSynced,
}: LinkedInstitutionCardProps) {
  const contentId = useId();
  const collapseContext = useContext(CollapseContext);
  const [isOpen, setIsOpen] = useState(defaultOpen);

  useEffect(() => {
    if (collapseContext?.expandSignal) {
      setIsOpen(true);
    }
  }, [collapseContext?.expandSignal]);

  useEffect(() => {
    if (collapseContext?.collapseSignal) {
      setIsOpen(false);
    }
  }, [collapseContext?.collapseSignal]);

  return (
    <Paper sx={{ overflow: 'hidden' }}>
      <Box sx={{ p: 2.5 }}>
        <Stack
          direction={{ xs: 'column', md: 'row' }}
          justifyContent="space-between"
          alignItems={{ xs: 'stretch', md: 'center' }}
          spacing={2}
        >
          <Stack direction="row" spacing={1} alignItems="flex-start" sx={{ minWidth: 0 }}>
            <IconButton
              size="small"
              aria-label={isOpen ? `Collapse ${title}` : `Expand ${title}`}
              aria-expanded={isOpen}
              aria-controls={contentId}
              onClick={() => setIsOpen((open) => !open)}
              sx={{ mt: 0.25 }}
            >
              {isOpen ? <ExpandLessIcon fontSize="small" /> : <ExpandMoreIcon fontSize="small" />}
            </IconButton>
            <Stack spacing={0.5} sx={{ minWidth: 0 }}>
              <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                <Button
                  color="inherit"
                  onClick={() => setIsOpen((open) => !open)}
                  aria-expanded={isOpen}
                  aria-controls={contentId}
                  sx={{ p: 0, minWidth: 0, minHeight: 0, justifyContent: 'flex-start', textAlign: 'left' }}
                >
                  <Typography variant="h6" component="span">
                    {title}
                  </Typography>
                </Button>
                {status ? (
                  <Chip
                    size="small"
                    variant="outlined"
                    color={
                      status === 'Connected'
                        ? 'success'
                        : status === 'Needs attention'
                          ? 'warning'
                          : 'default'
                    }
                    label={status}
                  />
                ) : null}
                <Tooltip title={info}>
                  <IconButton size="small" aria-label={`${title} sync details`} sx={{ color: 'text.secondary' }}>
                    <InfoOutlinedIcon fontSize="small" />
                  </IconButton>
                </Tooltip>
              </Stack>
              {summary || lastSynced ? (
                <Typography variant="body2" color="text.secondary">
                  {[summary, lastSynced ? `Last synced ${lastSynced}` : null].filter(Boolean).join(' · ')}
                </Typography>
              ) : null}
            </Stack>
          </Stack>
          {actions ? (
            <Stack
              direction={{ xs: 'column', sm: 'row' }}
              spacing={1}
              alignItems={{ xs: 'stretch', sm: 'center' }}
              sx={{ flexShrink: 0 }}
            >
              {actions}
            </Stack>
          ) : null}
        </Stack>
      </Box>
      <Collapse id={contentId} in={isOpen} timeout="auto" unmountOnExit>
        <Divider />
        {children}
      </Collapse>
    </Paper>
  );
}

interface CollapsibleSectionProps {
  title: string;
  description?: string;
  children: ReactNode;
  defaultOpen?: boolean;
}

export function CollapsibleSection({ title, description, children, defaultOpen = false }: CollapsibleSectionProps) {
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const contentId = useId();

  return (
    <Paper sx={{ overflow: 'hidden' }}>
      <Box sx={{ p: 2.5 }}>
        <Stack direction="row" spacing={1} alignItems="center">
          <IconButton
            size="small"
            aria-label={isOpen ? `Collapse ${title}` : `Expand ${title}`}
            aria-expanded={isOpen}
            aria-controls={contentId}
            onClick={() => setIsOpen((open) => !open)}
          >
            {isOpen ? <ExpandLessIcon fontSize="small" /> : <ExpandMoreIcon fontSize="small" />}
          </IconButton>
          <Box>
            <Button color="inherit" onClick={() => setIsOpen((open) => !open)} aria-expanded={isOpen} aria-controls={contentId}
              sx={{ p: 0, minWidth: 0, justifyContent: 'flex-start' }}>
              <Typography variant="h6" component="span">{title}</Typography>
            </Button>
            {description ? (
              <Typography variant="body2" color="text.secondary">
                {description}
              </Typography>
            ) : null}
          </Box>
        </Stack>
      </Box>
      <Collapse id={contentId} in={isOpen} timeout="auto" unmountOnExit>
        <Divider />
        {children}
      </Collapse>
    </Paper>
  );
}
