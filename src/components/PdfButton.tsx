import { FileText } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';

import { openPdfTab, sharePdf } from '@/lib/pdf';
import { useTheme } from '@/theme';

import { Button } from './Button';
import { Text } from './Text';

/** Génère le PDF à la demande et ouvre le partage du téléphone. */
export function PdfButton({
  label,
  html,
  fileName,
  variant = 'secondary',
}: {
  label: string;
  /** Document à imprimer ; peut venir du serveur (contrat signé) */
  html: () => string | Promise<string>;
  fileName: string;
  variant?: 'primary' | 'secondary';
}) {
  const { status } = useTheme();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  return (
    <View style={{ gap: 4 }}>
      <Button
        label={busy ? 'Préparation du PDF…' : label}
        icon={FileText}
        variant={variant}
        disabled={busy}
        onPress={async () => {
          setBusy(true);
          setError(undefined);
          const doc = html();
          // Document à télécharger : sur le web, l'onglet s'ouvre pendant le clic, sinon le navigateur le bloque
          const tab = typeof doc === 'string' ? null : openPdfTab();
          try {
            await sharePdf(await doc, fileName, tab);
          } catch {
            tab?.close();
            setError('Le PDF n’a pas pu être créé. Réessayez dans un instant.');
          } finally {
            setBusy(false);
          }
        }}
      />
      {error ? (
        <Text variant="small" color={status.late.fg}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}
