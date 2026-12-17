import { QRCodeSVG } from 'qrcode.react';

export function AndroidSetup({ origin }: { origin: string }) {
  if (!origin) return null;
  return (
    <section id="android-setup" aria-labelledby="android-setup-title">
      <div>
        <h2 id="android-setup-title">Set up Pathmark on Android</h2>
        <p>
          Install the APK you received from your Pathmark organizer. Scan this code with your
          phone’s camera to open this page, then tap Open in Pathmark. Check the address in the app
          before signing in.
        </p>
        <p>
          You can also enter this server address in the app: <strong>{origin}</strong>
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
