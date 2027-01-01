Fix pull request #{{pr.number}} in {{repo}} on branch {{branch}} (head `{{pr.head_sha}}`, base `{{pr.base_ref}}`).

- Title: {{pr.title}}
- URL: {{pr.url}}
- Detected issues: {{fix.reasons}}
- Status: CI: {{ci.failing_checks}} | Mergeable: {{pr.mergeable}} | Review: {{pr.review_decision}} | Unresolved threads: {{pr.unresolved_threads}}

Steps:

1. **Merge conflicts**: if the PR conflicts with `{{pr.base_ref}}`, fetch `origin/{{pr.base_ref}}`, rebase `{{branch}}` onto it, resolve conflicts cleanly, and push with `git push --force-with-lease`.
2. **Unresolved review comments**: inspect every unresolved thread or comment (human or Codex), apply valid fixes, and reply directly to unfounded comments with verified facts.
3. **CI checks and local validations**: diagnose failing checks, fix the root cause, and run the repository's local checks before pushing to the PR branch.
4. **Completion**: verify CI reruns on the new pushed commit, then write the result JSON to `{{result_path}}`.
