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
      {site.email && (
        <p>
          Email:{' '}
          <a href={'mailto:' + encodeURIComponent(site.email).replace('%40', '@')}>{site.email}</a>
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
          <h1>Plan walks and see what’s left</h1>
          <p className="lead">
            Pathmark gives volunteer groups a shared map to plan routes and see which roads the
            group has covered.
          </p>
          <div className="actions">
            {site.origin && (
              <a className="button" href="/#android-setup">
                Set up the Android app
              </a>
            )}
            <a className="text-link" href="#about">
              How it works
            </a>
          </div>
          <p className="status">
            <span /> Android closed beta
          </p>
        </div>
        <div className="map-card" aria-label="Example map of shared road coverage">
          <div className="map-top">Example map</div>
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
        <h2>How it works</h2>
        <div className="cards">
          <article>
            <span className="number">01</span>
            <h3>Plan the area</h3>
            <p>A coordinator chooses which roads to cover and can split the area into routes.</p>
          </article>
          <article>
            <span className="number">02</span>
            <h3>Walk a route</h3>
            <p>
              Choose a route or walk the whole area. Start and stop your walk in the Android app.
            </p>
          </article>
          <article>
            <span className="number">03</span>
            <h3>Share your coverage</h3>
            <p>Share your walk so the group can see which roads are covered and what’s left.</p>
          </article>
        </div>
      </section>
      <AndroidSetup origin={site.origin} />
      <section className="contact-section">
        <h2>Contact</h2>
        <Contact site={site} />
      </section>
    </>
  );
}
function Privacy({ site }: { site: Site }) {
  return (
    <article className="document">
      <h1>Pathmark privacy policy</h1>
      <p className="lead">
        On Android, Pathmark collects location only during a walk you start. When you share an
        ordinary walk, Pathmark sends the road sections it confirmed, not your raw GPS points.
      </p>
      <p className="updated">
        Last updated: {updated}. This policy covers the public website, private workspace and
        Android app.
      </p>
      <nav className="contents" aria-label="On this page">
        <a href="#location">Location and walks</a>
        <a href="#sharing">Who can see your data</a>
        <a href="#google">Google sign-in</a>
        <a href="#retention">How long data is kept</a>
        <a href="#choices">Your choices and contact</a>
      </nav>
      <section id="location">
        <h2>Location and walks</h2>
        <p>
          On Android, you need to allow location access and start a walk. Collection can continue
          while the screen is off or the phone is locked. Tap <strong>Stop</strong> in the app to
          end collection, even offline. The Android app asks you to confirm sign-out. Confirming
          ends any active walk. If tracking is interrupted, start a new walk.
        </p>
        <p>
          For ordinary walks, the app matches GPS points to roads on your device without saving the
          raw points. It saves confirmed road sections, counts and walk details such as times. When
          you share, the server receives the confirmed sections, walk times and details needed to
          sync them. A walk saved on your phone is not shared until the server confirms it.
        </p>
        <p>
          If you import a GPX track in the web workspace, your browser matches it to roads without
          uploading the file or its coordinates. If you share the result, Pathmark receives the
          confirmed road sections, walk times and sync details.
        </p>
        <p>
          In Android’s Debugging menu, signed-in admins can opt in to record raw GPS for their own
          test walks. They must opt in each time. Recordings stay on the device. Exports contain
          sensitive location data, so keep them private. After tapping Stop, admins can export or
          delete the recording under <strong>Private recordings</strong>.
        </p>
      </section>
      <section id="sharing">
        <h2>Who can see your data</h2>
        <p>
          Only people with access to a map can see its shared road coverage. Creating a map does not
          let you see other people’s private walk records. Pathmark admins can access those records.
          The map shows covered road sections, not live locations.
        </p>
        <p>
          A walk record entered manually on the web does not add coverage. Walkers and admins can
          add coverage separately by selecting road sections. Pathmark saves the sections, map
          version, who added them and when, not GPS points. The person who added the entry or an
          admin can remove it.
        </p>
        <h3>Website and map providers</h3>
        <p>
          The public pages don’t request location, load Google sign-in or use analytics or ads. Our
          hosting provider receives connection details such as your IP address, requested page and
          browser headers.
        </p>
        <p>
          OpenFreeMap provides the online basemap. Its requests expose connection details and the
          map area you’re viewing, but not your Pathmark account details or private walk
          contributions. Android can still collect location and stop a walk if the basemap is
          unavailable. Pathmark also downloads public OpenStreetMap road data from Geofabrik without
          sending your map boundaries, GPS traces or account credentials.
        </p>
      </section>
      <section id="google">
        <h2>Google sign-in</h2>
        <p>
          Pathmark uses Google to verify your identity. We store your Google account ID, name, email
          address and whether you’re a Pathmark admin. In closed beta, an admin must approve your
          email before you can sign in. Signing in does not grant access to a map.
        </p>
        <p>
          Pathmark uses Google user data only to sign you in and manage your access. We don’t save
          Google sign-in tokens in our database or browser storage. Google handles sign-in and
          device service data under its own policies.
        </p>
        <p>
          The web workspace uses cookies for sign-in. Your session ends when you sign out or after
          eight hours. On Android, you can copy a report of your latest sign-in attempt for support.
          It leaves out account details, tokens and the server address, and stays on your device
          unless you share it.
        </p>
      </section>
      <section id="retention">
        <h2>How long data is kept</h2>
        <p>
          Sign-in requests and sessions expire. Saved walks and private test recordings stay on your
          device until you remove them. For this closed beta, retention and deletion rules for
          server records, hosting logs and backups are not final.
        </p>
      </section>
      <section id="choices">
        <h2>Your choices and contact</h2>
        <p>
          You can change location permissions in Android settings. Signing out does not delete
          pending contributions, which stay linked to the account that saved them.
        </p>
        <p>
          Contact the operator to request access, a correction, withdrawal or deletion, or to ask
          what a request means for contributions and backups. You can’t delete your account yourself
          in Pathmark. Don’t include raw location data or credentials in your request.
        </p>
        <div id="operator">
          <Contact site={site} />
        </div>
      </section>
    </article>
  );
}
function Terms({ site }: { site: Site }) {
  return (
    <article className="document">
      <h1>Use &amp; limitations</h1>
      <p className="updated">Last updated: {updated}.</p>
      <section>
        <h2>Walk safely</h2>
        <p>
          Pathmark is for invited volunteers walking public roads. Follow access and traffic rules
          and your organizer’s instructions. Respect private property. Don’t use the app while
          driving or when looking at your phone would be unsafe.
        </p>
      </section>
      <section>
        <h2>Road coverage isn’t proof of delivery</h2>
        <p>
          Coverage shows which road sections were walked, not which homes were visited or what was
          delivered. Don’t enter recipient details, ticket numbers, payments or other lottery
          records.
        </p>
      </section>
      <section>
        <h2>Closed beta</h2>
        <p>
          Ask a Pathmark admin to approve your Google account email before signing in. You still
          need access to a map to use it. There is no public app download.
        </p>
        <p>
          GPS and road data can be wrong, and tracking can be interrupted. Don’t rely on Pathmark
          for navigation or emergencies.
        </p>
      </section>
      <section>
        <h2>Questions</h2>
        <Contact site={site} />
        <p>
          See the <a href="/privacy/">privacy policy</a> for details about your data.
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
        <aside className="draft-banner">Preview · Operator and contact details are not set.</aside>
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
        <nav aria-label="Footer navigation">
          <a href="/privacy/">Privacy policy</a>
          <a href="/terms/">Use & limitations</a>
          {site.email && (
            <a href={'mailto:' + encodeURIComponent(site.email).replace('%40', '@')}>Contact</a>
          )}
        </nav>
      </footer>
    </div>
  );
}
