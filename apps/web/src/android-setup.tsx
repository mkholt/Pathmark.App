import { QRCodeSVG } from 'qrcode.react';

export function AndroidSetup({ origin }: { origin: string }) {
  if (!origin) return null;
  return (
    <section id="android-setup" aria-labelledby="android-setup-title">
      <div>
        <h2 id="android-setup-title">Set up Pathmark on Android</h2>
        <p>
          Install the APK from your organizer. On your phone, tap <strong>Open in Pathmark</strong>.
          If you’re on a computer, scan the QR code with your phone to open this page first.
        </p>
        <p>
          Check the server address in the app before signing in. You can also enter it yourself:{' '}
          <strong>{origin}</strong>
        </p>
        <a className="button" href={`pathmark:///connect?origin=${encodeURIComponent(origin)}`}>
          Open in Pathmark
        </a>
      </div>
      <QRCodeSVG
        className="setup-qr"
        value={`${origin}/#android-setup`}
        title="QR code for the Pathmark Android setup page"
        role="img"
        size={192}
        marginSize={4}
      />
    </section>
  );
}
