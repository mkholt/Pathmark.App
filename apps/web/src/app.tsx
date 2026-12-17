import { AndroidSetup } from './android-setup';
import { updated, type Page, type Site } from './site';
function Contact({ site }: { site: Site }) {
  return (
    <>
      {site.operator && (
        <p>
          Operator: <strong>{site.operator}</strong>.
        </p>
      )}
      {site.email ? (
        <p>
          Questions, access requests or deletion requests:{' '}
          <a href={'mailto:' + encodeURIComponent(site.email).replace('%40', '@')}>{site.email}</a>.
        </p>
      ) : (
        <p className="draft" role="note">
          Draft notice: the operator’s name and monitored privacy contact must be configured before
          this website is published or submitted for review.
        </p>
      )}
    </>
  );
}
function Home({ site }: { site: Site }) {
  return (
    <>
      <section className="hero">
        <div>
          <span className="eyebrow">Private by design. Shared by volunteers.</span>
          <h1>
            A little less overlap.
            <br />A lot more ground covered.
          </h1>
          <p className="lead">
            Pathmark helps trusted volunteer groups see which public roads have been walked, so
            everyone can work together without keeping records about individual homes.
          </p>
          <div className="actions">
            <a className="button" href="/privacy/">
              How we handle your data <span aria-hidden="true">↗</span>
            </a>
            <a className="text-link" href="#about">
              Meet Pathmark ↓
            </a>
          </div>
          <p className="status">
            <span /> In development · Private Android testing
          </p>
        </div>
        <div
          className="map-card"
          aria-label="Illustration of shared road coverage, not actual tracking data"
        >
          <div className="map-top">
            <span>One area. One shared view.</span>
            <span className="illustration-label">Illustration</span>
          </div>
          <svg viewBox="0 0 400 320" aria-hidden="true">
            <defs>
              <pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse">
                <path d="M40 0H0V40" fill="none" stroke="#d6ded2" strokeWidth="1" />
              </pattern>
            </defs>
            <rect width="400" height="320" fill="url(#grid)" />
            <path
              d="M30 75H245V245H370M80 300V170H320M180 15V170M245 105H345"
              fill="none"
              stroke="#fff"
              strokeWidth="20"
              strokeLinejoin="round"
            />
            <path
              d="M30 75H245V170H320M80 300V170H180V15"
              fill="none"
              stroke="#2f7654"
              strokeWidth="8"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
            <path
              d="M245 170V245H370M245 105H345M180 170H245"
              fill="none"
              stroke="#a8b1a2"
              strokeWidth="8"
              strokeLinecap="round"
              strokeDasharray="4 12"
            />
          </svg>
          <div className="legend">
            <span>
              <i className="covered" />
              Shared coverage
            </span>
            <span>
              <i />
              Still to walk
            </span>
          </div>
        </div>
      </section>
      <section id="about">
        <span className="eyebrow">What Pathmark is for</span>
        <h2>
          Coordinate the roads.
          <br />
          Not the people behind the doors.
        </h2>
        <div className="cards">
          <article>
            <span className="number">01</span>
            <h3>A clearly defined area</h3>
            <p>
              A coordinator chooses which public roads to cover and reviews the area before sharing
              it with walkers.
            </p>
          </article>
          <article>
            <span className="number">02</span>
            <h3>Tracking you control</h3>
            <p>
              The Android app collects location only during an explicitly started walk, including
              while the screen is closed. Volunteers stop tracking inside the app.
            </p>
          </article>
          <article>
            <span className="number">03</span>
            <h3>A private shared picture</h3>
            <p>
              Pathmark shows aggregate road coverage to invited area members—not live volunteer
              locations, leaderboards or other people’s walk histories.
            </p>
          </article>
        </div>
      </section>
      <section className="privacy-strip">
        <div>
          <span className="eyebrow">An important distinction</span>
          <h2>Road coverage is not proof of delivery.</h2>
          <p>
            Pathmark does not record homes, households, recipients, ticket numbers, payments or
            delivery outcomes. It is a coordination tool, not a sales or customer database.
          </p>
        </div>
        <a className="text-link" href="/privacy/">
          Read the privacy policy ↗
        </a>
      </section>
      <AndroidSetup origin={site.origin} />
      <section className="contact-section">
        <h2>Private workspace, not a public service.</h2>
        <p>
          Pathmark supports Android walks, invited map access and shared roadway coverage. Device
          reliability, field accuracy and production operations still need validation. Map access is
          managed separately from sign-in. APK downloads are not published on this website.
        </p>
        <Contact site={site} />
      </section>
    </>
  );
}
function Privacy({ site }: { site: Site }) {
  return (
    <article className="document">
      <span className="eyebrow">Transparency first</span>
      <h1>Pathmark privacy policy</h1>
      <p className="lead">What we process, and what we deliberately leave out.</p>
      <p className="updated">
        Last updated: {updated}. Covers the public pages, private web workspace and Android
        participant app. Hosting, retention and production acceptance must be confirmed by the
        operator before launch.
      </p>
      <section id="operator">
        <h2>1. Operator and purpose</h2>
        <p>
          Pathmark coordinates visited public roadway alignments for private volunteer work.
          Coverage is not proof of delivery. It does not record households, recipients, payments or
          delivery outcomes.
        </p>
        <Contact site={site} />
      </section>
      <section>
        <h2>2. Visiting this website</h2>
        <p>
          The public homepage, privacy and terms pages do not request location or load analytics,
          advertising, third-party fonts or Google sign-in. The private workspace loads Google
          Identity Services when sign-in is configured.
        </p>
        <p>
          Hosting receives connection information such as IP address, requested URL and browser
          headers. The operator must confirm access-log, security-log and backup settings and their
          retention. Do not include credentials, private invitation codes or location traces in
          logs.
        </p>
      </section>
      <section id="google">
        <h2>3. Google sign-in and Google user data</h2>
        <p>
          Web sign-in uses Google's provided button; Android uses the maintained Google Sign-In
          library. The server verifies the Google ID token. Pathmark requests basic identity, not
          Gmail, Drive, contacts, calendars, refresh tokens or offline Google API access.
        </p>
        <p>
          Pathmark stores your Google subject, name, email and admin status to authenticate you and
          enforce map-scoped access. For the closed beta, admins add approved Google account emails
          before participants sign in. Creator and Walker are permissions for a particular map, not
          global account roles. Google tokens are not stored in the Pathmark database or browser
          storage.
        </p>
        <p>
          The web workspace uses host-only Secure/HttpOnly cookies for sign-in challenges and
          sessions. Sessions expire after eight hours and are revoked at sign-out. Token hashes,
          challenge hashes and expiry metadata are stored server-side; CSRF values stay in browser
          memory. These are functional authentication cookies, not advertising cookies.
        </p>
        <p>
          The separate Android Google compatibility test reports only classified outcomes and public
          configuration/version details. It excludes account identity, token contents and raw
          provider messages. Copying diagnostics is explicit and places the report in your device
          clipboard.
        </p>
        <p>
          Pathmark does not sell Google user data or use it for advertising or unrelated purposes.
          Google independently processes sign-in and device-service data under its own policies.
        </p>
      </section>
      <section id="location">
        <h2>4. Location, background collection and road coverage</h2>
        <p>
          Collection starts only after an explicit Start with the required location permissions. An
          active walk can continue with the screen closed or phone locked. Stop is an in-app action
          and does not require network access. An interrupted walk requires explicit Start;
          operating-system restoration and device reliability remain under testing.
        </p>
        <p>
          Ordinary matching processes GPS fixes transiently on-device. Local state includes
          confirmed roadway IDs/intervals, walk metadata, counts and timestamps. Sharing sends
          confirmed required-roadway IDs and synchronization metadata to the private backend, not
          raw GPS fixes. A server receipt, not a pending local save, confirms sharing.
        </p>
        <p>
          On the web, your browser matches a GPX track without sending the file or its coordinates.
          If you choose to share the result, Pathmark receives the confirmed roadway IDs, walk times
          and synchronization metadata.
        </p>
        <p>
          Shared coverage is scoped to authorized area members. A map creator cannot read another
          person's private walk records; admins are the explicit exception. Manual web walk records
          are metadata records and do not add coverage. Separately, walkers and admins can add
          manual coverage by selecting roadway sections in the browser. Each entry stores the
          selected section IDs, map version, author and time of entry, not GPS fixes. The author or
          an admin can remove the entry.
        </p>
        <p>
          Ordinary walks do not store raw GPS. On Android, a signed-in administrator can use the
          Debugging menu to record their own consenting adult test walk only after opting in for
          that walk. Recordings stay on-device; after Stop, you can export or delete them in Private
          recordings. Exports contain sensitive location data. Keep them private and do not send
          them as routine diagnostics.
        </p>
      </section>
      <section id="sharing">
        <h2>5. Sharing, service providers and security</h2>
        <p>
          The backend stores account, map/access, hashed invitation/session/challenge and walk,
          confirmed-ID receipt and manual coverage data in a single-instance SQLite database. It has
          no raw-GPS upload endpoint. HTTPS, server-verified identity, exact-origin/CSRF checks and
          map permissions protect access; these controls do not constitute a completed security
          audit.
        </p>
        <p>
          OpenFreeMap provides the online basemap, fonts and sprites. Requests reveal connection
          information and the viewed tile area to that provider, but do not include Pathmark Google
          identity or private walk contributions. Google and Android device services also
          communicate with their providers. Map network failure must not prevent local collection or
          Stop.
        </p>
        <p>
          Creators can import public roadway data from a regional OpenStreetMap snapshot that the
          server downloads from Geofabrik. Pathmark does not send map boundaries, GPS traces or
          account credentials to Geofabrik. Actual hosting providers, regions and backup
          arrangements must be confirmed before production collection.
        </p>
      </section>
      <section id="retention">
        <h2>6. How long data is kept</h2>
        <p>
          Session and login challenges have expiry limits. Pathmark does not yet implement a
          complete account, contribution or backup retention/deletion lifecycle. Local saved walks
          and private recordings remain until explicitly managed. The operator must set and verify
          retention, deletion and backup procedures before production use.
        </p>
      </section>
      <section id="choices">
        <h2>7. Your choices, access and deletion</h2>
        <p>
          You can Stop collection, manage device permissions, sign out, and explicitly export/delete
          sealed private test recordings. Sign-out clears private account screens but does not stop
          a walk or silently discard pending local work. Pending contributions remain bound to their
          original account.
        </p>
        <p>
          Contact the operator for account access, correction, withdrawal or deletion requests,
          including effects on stored contributions and backups. A complete self-service
          account/contribution deletion workflow is not implemented. Do not send tokens, signing
          keys or raw location traces with routine requests.
        </p>
        <Contact site={site} />
      </section>
      <section>
        <h2>8. Changes and service limits</h2>
        <p>
          Production operations and data-lifecycle safeguards are not yet complete. Device,
          supervised-account, field and production-signing acceptance remain open. The operator must
          review this notice against the actual deployment before publication and update it before
          changing processing.
        </p>
      </section>
    </article>
  );
}
function Terms({ site }: { site: Site }) {
  return (
    <article className="document">
      <span className="eyebrow">Use and limitations</span>
      <h1>Pathmark is a coordination tool.</h1>
      <p className="updated">Updated {updated}.</p>
      <section>
        <h2>Private volunteer work</h2>
        <p>
          Pathmark is intended for invited volunteers coordinating public-road walks. Respect public
          access, private property, traffic rules and the organiser’s instructions. Do not use the
          app while driving or when interacting with a phone would be unsafe.
        </p>
      </section>
      <section>
        <h2>Reliability and limitations</h2>
        <p>
          The Android app supports Google sign-in and explicitly started background collection. It
          is not a production service, navigation aid, delivery record, emergency tool or guarantee
          of tracking continuity. GPS and imported road data can be inaccurate.
        </p>
      </section>
      <section>
        <h2>No proof of delivery or lottery records</h2>
        <p>
          Coverage represents road pieces walked, not homes reached or material delivered. Do not
          submit ticket numbers, payments, customers, recipient data or other lottery information.
        </p>
      </section>
      <section>
        <h2>Accounts and availability</h2>
        <p>
          Pathmark is in closed beta. Ask a Pathmark admin to approve your Google account email
          before signing in. Signing in or running a compatibility test does not grant map
          membership. There is no public app download.
        </p>
      </section>
      <section>
        <h2>Questions</h2>
        <Contact site={site} />
        <p>
          Read the <a href="/privacy/">privacy policy</a> before using Pathmark.
        </p>
      </section>
    </article>
  );
}
export function App({ page, site, roadMark }: { page: Page; site: Site; roadMark: string }) {
  return (
    <div className="public-site">
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header className="header">
        <a className="brand" href="/" aria-label="Pathmark home">
          <img src={roadMark} width={36} height={36} alt="" aria-hidden="true" />
          <span>Pathmark</span>
        </a>
        <nav aria-label="Main navigation">
          <a href="/app">Open workspace</a>
          {site.origin && <a href="/#android-setup">Android setup</a>}
          <a href="/" aria-current={page === 'home' ? 'page' : undefined}>
            About
          </a>
          <a href="/privacy/" aria-current={page === 'privacy' ? 'page' : undefined}>
            Privacy
          </a>
          <a href="/terms/" aria-current={page === 'terms' ? 'page' : undefined}>
            Use & limitations
          </a>
        </nav>
      </header>
      {(!site.operator || !site.email) && (
        <aside className="draft-banner">
          Preview · Operator/contact details must be supplied before publication.
        </aside>
      )}
      <main id="main">
        {page === 'home' ? (
          <Home site={site} />
        ) : page === 'privacy' ? (
          <Privacy site={site} />
        ) : page === 'terms' ? (
          <Terms site={site} />
        ) : (
          <article className="document">
            <h1>Page not found</h1>
            <a href="/">Return to Pathmark</a>
          </article>
        )}
      </main>
      <footer>
        <a className="brand" href="/">
          <img src={roadMark} width={36} height={36} alt="" aria-hidden="true" />
          <span>Pathmark</span>
        </a>
        <p>Private road coverage. Not a record of individual deliveries.</p>
        <nav aria-label="Footer navigation">
          <a href="/privacy/">Privacy policy</a>
          <a href="/terms/">Use & limitations</a>
          {site.email && (
            <a href={'mailto:' + encodeURIComponent(site.email).replace('%40', '@')}>Contact</a>
          )}
        </nav>
        <small>In development · {updated}</small>
      </footer>
    </div>
  );
}
