import type { ReactNode } from 'react';
import { Alert, Button, Center, Group, Loader, Stack, Text, ThemeIcon, Title } from '@mantine/core';
import { AlertCircle, Map } from 'lucide-react';
export function PageHeading({
  eyebrow,
  title,
  children,
  action,
}: {
  eyebrow: string;
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <Group justify="space-between" align="flex-end" mb="xl" gap="lg">
      <div>
        <Text className="eyebrow" mb={8}>
          {eyebrow}
        </Text>
        <Title order={1} size="h2">
          {title}
        </Title>
        <Text c="dimmed" mt={8} maw={660}>
          {children}
        </Text>
      </div>
      {action}
    </Group>
  );
}
export function Failure({ message, retry }: { message?: string; retry?: () => void }) {
  return message ? (
    <Alert
      color="red"
      title="Could not complete the request"
      icon={<AlertCircle size={18} />}
      role="alert"
      mb="md"
    >
      {message}
      {retry && (
        <Button variant="subtle" color="red" onClick={retry}>
          Try again
        </Button>
      )}
    </Alert>
  ) : null;
}
export function Loading() {
  return (
    <Center mih={160} aria-label="Loading">
      <Loader color="forest" />
    </Center>
  );
}
export function Empty({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Stack className="empty-state" align="center" gap="sm">
      <ThemeIcon size={52} radius="xl" variant="light">
        <Map size={24} />
      </ThemeIcon>
      <Title order={3}>{title}</Title>
      <Text c="dimmed" ta="center" maw={440}>
        {children}
      </Text>
    </Stack>
  );
}
