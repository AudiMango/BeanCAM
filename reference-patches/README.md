# AutoCAM reference changes

The standalone BeanCAM app is in `../app`. These patches preserve earlier local
experiments in separate upstream checkouts; they are not required to run BeanCAM.

| Patch | Upstream | Base commit |
|---|---|---|
| Website.patch | https://github.com/AutoCAM-FRC/Website | 5cd65fa6217c4e7b885ad5909417e347eced632a |
| Runner.patch | https://github.com/AutoCAM-FRC/Runner | 023eae35f69711375231022c572b5e5eff49165e |

Apply each patch with `git apply` from a checkout of its stated base. Website's
locally added pnpm manifests are saved in `Website/` beside these patches. Full
upstream source/license history remains in its original repository. No local
credentials, data stores or prototype test-account configuration are included.
