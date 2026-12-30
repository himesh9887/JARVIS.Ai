# Mobile Testing Matrix

| Test Case | Target | Expected Result | Status |
|---|---|---|---|
| Permission Granted / Denied / Revoked | Mobile tab -> Permission Center | Real OS status updates; revocation detected on resume | Needs physical device run |
| WhatsApp Installed vs Not Installed | `MainActivity.isPackageInstalled("com.whatsapp")` & `wa.me` | Opens chat draft with Send step; shows not-installed error if missing | Needs physical Android run |
| Contact Selection & Dialer | `OPEN_DIALER` / `navigator.contacts.select` | Confirms before opening system dialer (`tel:`) | Needs physical device run |
| SMS Composer | `PREPARE_SMS` | Confirms before opening `sms:` composer; never sends silently | Needs physical device run |
| Camera, Gallery & Document Upload | `OPEN_CAMERA` / `PICK_IMAGE` / `uploadFile` | Opens native camera/gallery, previews image, uploads to backend | Needs physical device run |
| Location & Maps | `GET_LOCATION` / `OPEN_MAPS` | Foreground GPS coordinates + Google Maps search link | Needs physical device run |
| Voice Interruption, Pause, Resume & ElevenLabs | `JarvisDashboard.tsx` | `eleven_multilingual_v2` / `eleven_flash_v2_5` playback, Pause/Resume/Interrupt | Automated backend tests pass; live mobile audio check recommended |
| Structured Mobile Action Engine & Phone Validation | `backend/tests/jarvis.test.ts` | Parses SMS, Camera, Maps, Timer, Calendar, WhatsApp E.164 | Automated unit test pass |
