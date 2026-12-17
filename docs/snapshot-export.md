# Export a public source snapshot

Keep the origin repository private. Export the reviewed tree into an empty folder outside this workspace; do not clone or copy `.git`, and do not make the existing repository public.

1. Review the exact files to export. Only synthetic test fixtures should be included. Exclude real map exports, walk reports, local settings, generated atlas images, databases, APKs, server archives, and signing material. Check file names, text, binary assets, and metadata. A pattern scan does not establish that a file is safe to publish.
2. Confirm licensing before publication. This checkout does not grant an open-source license to the project code. Decide whether to grant reuse rights for the code and brand, and preserve third-party notices and attribution. The synthetic test geometry is synthetic and marked CC0; OpenStreetMap data imported later has separate ODbL obligations.
3. Use an empty destination. To export the **staged** tree, review `git diff --cached` and `git status --short`, then run the following from this repository (replace the destination with your empty directory):

   ```sh
   git checkout-index --all --prefix=/absolute/path/to/empty-snapshot/
   ```

   Stage the intended edits and additions first; unstaged changes are not included. Alternatively, archive a reviewed local commit with `git archive`. Neither approach copies Git history, ignored build output, or hosted workflow artifacts.
4. Verify that the export has no `.git` directory and review it as a standalone source tree. Run `pnpm install --frozen-lockfile` and `pnpm check` there before creating the new repository. Use a public-safe commit identity if you do not want to publish a personal email address.
5. Set up build and deployment inputs independently. Keep official signed APKs, private operator configuration, and official distribution workflows in the private repository if the binaries are not for public distribution. GitHub Actions logs and artifacts uploaded in a public repository are not a private file store. Do not copy private signing secrets into the public repository; the Android package and version-code sequence for existing installations belong to the official distribution channel.
