# Reference QA and release checks

The reference frontend was tested against a reconstructed local backend with simulated data. Chromium checks covered Load demo, six scenarios, three severe-delay alternatives, station autofill and preservation of a manually changed origin. The severe-delay page had no horizontal document overflow at 320, 375, 390, 768, 920, 1024, 1280 and 1440 pixels.

For the actual checkout use the installer's build, lint and test output. Verify the demo in Safari and review keyboard navigation, the return control and mobile layout before release. Cloud delivery and live train data remain unverified.
