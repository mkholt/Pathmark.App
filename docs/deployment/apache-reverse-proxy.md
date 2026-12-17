# Put Pathmark behind Apache

Use Apache to serve HTTPS and forward every path to Pathmark on the same host at
`http://127.0.0.1:7240`. Pathmark serves the website and API from one origin, so proxy `/`,
not just `/api`. Keep the Pathmark listener on loopback; do not open port `7240` to the network.

## 1. Prepare the hostname and Pathmark service

- Point the Pathmark hostname at the Apache host and obtain a trusted TLS certificate for it.
  The example uses `pathmark.example.invalid`, a placeholder. Replace it throughout with your deployment hostname.
- Set `WEB_ORIGIN` in the Pathmark host configuration. Register the exact HTTPS origin, with no path or
  trailing slash, under Authorized JavaScript origins on the Google Web OAuth client.
  Android setup uses this exact HTTPS origin from the deployed homepage. It is not embedded in the APK.
  See [deployment variables](variables.md).
- Start Pathmark (see the [systemd service guide](systemd-service.md) for the compiled server)
  and check it from the Apache host before configuring the proxy:

  ```sh
  curl -fsS http://127.0.0.1:7240/health
  ```

  Expect `{"status":"ok"}`. If you changed Pathmark’s `PORT`, use that port here and in both
  proxy directives below.

## 2. Configure the HTTPS virtual host

If Apache already has an HTTPS virtual host for this hostname, keep its TLS settings and add
or update the proxy directives there. Otherwise, create a dedicated virtual host. On Debian or
Ubuntu, put it in `/etc/apache2/sites-available/pathmark.conf` and replace the certificate paths
before enabling it.

```apache
<VirtualHost *:443>
    ServerName pathmark.example.invalid

    SSLEngine on
    SSLCertificateFile /path/to/fullchain.pem
    SSLCertificateKeyFile /path/to/privkey.pem

    ProxyRequests Off
    ProxyPreserveHost On
    ProxyPass        "/" "http://127.0.0.1:7240/"
    ProxyPassReverse "/" "http://127.0.0.1:7240/"
</VirtualHost>
```

Keep any port 80 virtual host for this hostname redirect-only. Leave `ProxyRequests Off` so
Apache does not act as an open forward proxy. Let Pathmark handle missing routes instead of
rewriting them to the homepage. Preserve request and response headers, including `Origin`,
`Authorization`, and `Set-Cookie`. Do not log credentials, cookies, or request bodies.

Pathmark does not trust forwarded client IP headers. Requests without a session cookie or
`Authorization` header share a rate-limit bucket by proxy IP. Do not enable broad trust of
forwarded headers to work around rate limiting.

## 3. Enable the site and reload Apache

On Debian or Ubuntu, run the following. Skip `a2ensite` if you edited an already-enabled site.
On other distributions, use the equivalent module, configuration test, and reload commands.

```sh
sudo a2enmod proxy proxy_http ssl
sudo a2ensite pathmark.conf
sudo apache2ctl configtest && sudo systemctl reload apache2
```

## 4. Verify from a client

```sh
curl -fsS https://pathmark.example.invalid/health
```

Expect `{"status":"ok"}` without bypassing certificate validation. If loopback works but the
public URL fails, check DNS, port 443 reachability, the TLS certificate, and the virtual host’s
backend address. A successful health check does not verify authentication: open `/privacy/`
and `/terms/` while signed out, then open `/app` and test Google sign-in, map access, sign-out,
and access denial. If sign-in fails, recheck that the browser origin, Pathmark’s configured origin, and Google’s
Authorized JavaScript origin match exactly.
