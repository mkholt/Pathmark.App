import { designTokens as tokens } from '@pathmark/brand/tokens';
import { brand, forest } from '@pathmark/brand';
import roadMark from '@pathmark/brand/roadmark.svg?url';
import '@mantine/core/styles.css';
import './workspace.css';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  Anchor,
  AppShell,
  Badge,
  Burger,
  Button,
  Container,
  createTheme,
  rem,
  Group,
  MantineProvider,
  NavLink,
  Paper,
  Stack,
  Text,
  Title,
} from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { Footprints, LogOut, Map, Settings } from 'lucide-react';
import { usePageContext } from 'vike-react/usePageContext';
import { SessionContext } from './api';

import { anonymousApi, createApi, isUnauthorized, type SessionView } from './client';
import { Failure, Loading } from './components';
import { GoogleSignIn } from './google-sign-in';

const theme = createTheme({
  primaryColor: 'forest',
  defaultRadius: rem(tokens.radius.control),
  radius: { md: rem(tokens.radius.control), lg: rem(tokens.radius.card) },
  spacing: {
    xs: rem(tokens.space.xs),
    sm: rem(tokens.space.sm),
    md: rem(tokens.space.lg),
    lg: rem(tokens.space.xl),
    xl: rem(tokens.space.xxl),
  },
  fontSizes: {
    xs: rem(tokens.type.caption.size),
    sm: rem(tokens.type.detail.size),
    md: rem(tokens.type.body.size),
    lg: rem(tokens.type.section.size),
    xl: rem(tokens.type.title.size),
  },
  lineHeights: { md: String(tokens.type.body.lineHeight) },
  black: brand.text,
  primaryShade: 8,
  fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif',
  headings: {
    fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif',
    fontWeight: '650',
  },
  colors: { forest },
});
export default function Layout({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<SessionView | null>();
  const [error, setError] = useState<string>();
  const [retry, setRetry] = useState(0);
  const [opened, { toggle, close }] = useDisclosure();
  const expired = useCallback(() => setSession(null), []);
  const page = usePageContext();
  useEffect(() => {
    const controller = new AbortController();
    void anonymousApi.getSession
      .query(undefined, { signal: controller.signal })
      .then((value) => {
        setSession(value);
        setError(undefined);
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        if (isUnauthorized(cause)) setSession(null);
        else setError('The workspace is unavailable. Check that the API is running and try again.');
      });
    return () => controller.abort();
  }, [retry]);
  const logout = async () => {
    try {
      await createApi(session?.csrfToken).logout.mutate();
      setSession(null);
      try {
        window.google?.accounts?.id?.disableAutoSelect();
      } catch {
        /* Google UI cleanup must not undo a confirmed Pathmark logout. */
      }
    } catch {
      setError('Sign-out failed. Try again.');
    }
  };
  const links = [
    { href: '/app/maps', label: 'Maps', icon: Map },
    { href: '/app/walks', label: 'Walk records', icon: Footprints },
    ...(session?.isAdmin
      ? [{ href: '/app/settings', label: 'System settings', icon: Settings }]
      : []),
  ];
  return (
    <MantineProvider theme={theme} defaultColorScheme="light">
      {session ? (
        <SessionContext.Provider value={{ session, expired }}>
          <AppShell
            header={{ height: 76 }}
            navbar={{ width: 242, breakpoint: 'sm', collapsed: { mobile: !opened } }}
            padding={{ base: 'md', sm: 'xl' }}
          >
            <AppShell.Header>
              <Group
                className="workspace-header-row"
                h="100%"
                px={{ base: 'md', sm: 'xl' }}
                gap="sm"
                justify="space-between"
                wrap="nowrap"
              >
                <Group gap="sm" wrap="nowrap" flex="none">
                  <Burger
                    className="workspace-header-action"
                    opened={opened}
                    onClick={toggle}
                    hiddenFrom="sm"
                    size="sm"
                    aria-label="Toggle navigation"
                  />
                  <Brand />
                </Group>
                <Group gap="sm" wrap="nowrap" miw={0}>
                  <Text size="sm" visibleFrom="sm" truncate>
                    {session.name || 'Your workspace'}
                  </Text>
                  <Badge flex="none" variant="light" color={session.isAdmin ? 'forest' : 'gray'}>
                    {session.isAdmin ? 'Admin' : 'Member'}
                  </Badge>
                  <Button
                    className="workspace-header-action"
                    flex="none"
                    variant="subtle"
                    color="gray"
                    size="xs"
                    leftSection={<LogOut size={16} />}
                    onClick={() => void logout()}
                  >
                    Sign out
                  </Button>
                </Group>
              </Group>
            </AppShell.Header>
            <AppShell.Navbar p="md">
              <Text className="eyebrow" px="sm" mt="md" mb="sm">
                WORKSPACE
              </Text>
              <Stack gap={6}>
                {links.map((link) => (
                  <NavLink
                    key={link.href}
                    component="a"
                    href={link.href}
                    label={link.label}
                    leftSection={<link.icon size={19} />}
                    active={
                      page.urlPathname === link.href ||
                      (link.href === '/app/maps' && page.urlPathname === '/app')
                    }
                    onClick={close}
                    className="workspace-link"
                  />
                ))}
              </Stack>
            </AppShell.Navbar>
            <AppShell.Main>
              <Container size="lg" px={0}>
                <Failure message={error} />
                {children}
              </Container>
            </AppShell.Main>
          </AppShell>
        </SessionContext.Provider>
      ) : (
        <Container size="lg" py="xl">
          <Brand />
          <Failure message={error} retry={() => setRetry((x) => x + 1)} />
          {session === undefined && !error ? (
            <Loading />
          ) : (
            <div className="sign-in-grid">
              <div>
                <Text className="eyebrow" mb="lg">
                  PATHMARK WORKSPACE
                </Text>
                <Title order={1} className="welcome-title">
                  Your maps.
                  <br />
                  Your walks.
                </Title>
                <Text size="lg" c="dimmed" maw={470} mt="lg">
                  Manage maps and walks.
                </Text>
              </div>
              <Paper className="sign-in-card" p={{ base: 'xl', sm: 40 }} withBorder>
                <Stack gap="lg">
                  <Title order={2}>Sign in to Pathmark</Title>
                  <Text c="dimmed">
                    Pathmark is in closed beta. Sign in with the Google account a Pathmark admin
                    approved for you.
                  </Text>
                  <GoogleSignIn signedIn={setSession} />

                  <Group gap="md" justify="center">
                    <Anchor rel="external" href="/" size="xs" c="dimmed">
                      About
                    </Anchor>
                    <Anchor rel="external" href="/privacy/" size="xs" c="dimmed">
                      Privacy
                    </Anchor>
                    <Anchor rel="external" href="/terms/" size="xs" c="dimmed">
                      Use &amp; limitations
                    </Anchor>
                  </Group>
                </Stack>
              </Paper>
            </div>
          )}
        </Container>
      )}
    </MantineProvider>
  );
}
function Brand() {
  return (
    <Group gap={10} wrap="nowrap" role="img" aria-label="Pathmark">
      <img src={roadMark} width={36} height={36} alt="" />
      <Text className="workspace-wordmark" fw={750} size="xl" c={brand.ink}>
        Pathmark
      </Text>
    </Group>
  );
}
