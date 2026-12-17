import { designTokens as tokens } from '@pathmark/brand/tokens';
import { StyleSheet } from 'react-native';
export { tokens };
export const styles = StyleSheet.create({
  page: { padding: tokens.space.lg, gap: tokens.space.lg },
  card: {
    padding: tokens.space.lg,
    gap: tokens.space.md,
    backgroundColor: tokens.color.surface,
    borderColor: tokens.color.border,
    borderWidth: 1,
    borderRadius: tokens.radius.card,
    borderCurve: 'continuous',
  },
  text: {
    color: tokens.color.text,
    fontSize: tokens.type.body.size,
    lineHeight: tokens.type.body.size * tokens.type.body.lineHeight,
  },
  detail: {
    color: tokens.color.muted,
    fontSize: tokens.type.detail.size,
    lineHeight: tokens.type.detail.size * tokens.type.detail.lineHeight,
  },
  heading: { color: tokens.color.primary, fontSize: tokens.type.section.size, fontWeight: '600' },
  input: {
    color: tokens.color.text,
    backgroundColor: tokens.color.surface,
    borderColor: tokens.color.muted,
    borderWidth: 1,
    borderRadius: tokens.radius.control,
    minHeight: tokens.target.native,
    padding: tokens.space.md,
    fontSize: tokens.type.body.size,
  },
});
