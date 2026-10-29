# Deployment preparation

## Current route: private GitHub repository + Render

Railway has paused new account registrations while it recovers from an October 21 incident, with no reopening date announced. The prepared fallback is a Render web service linked to a private GitHub repository. `render.yaml` sets the Node runtime, free compute plan, `npm install`, `npm start`, and `/api/health` health checks. Render publishes an HTTPS `onrender.com` URL.

### Free service behavior

Render free web services sleep after 15 minutes without inbound traffic. A request wakes the service, which can take about a minute. Free instances may restart, and Split Signal holds room state in memory; active rooms therefore end if the service sleeps, restarts, or redeploys. Players should use the public URL to wake the service and then create a fresh room. The app's EventSource reconnects and fetches a current snapshot after stream drops. This is suitable for a contest demo, but it does not guarantee continuous room availability.

Render documents 750 free instance hours per workspace per calendar month. Free services are suspended if free hours run out; if no payment method is on file, Render also suspends services rather than charging for excess bandwidth or build minutes. Do not add a payment method or select a paid plan for this launch.

## Steps to launch

1. Create a **private** GitHub repository and upload this project folder.
2. Sign in to Render with GitHub and connect only the new private Split Signal repository.
3. Create a Blueprint from that repository. Render reads `render.yaml`; choose the free web-service instance and do not add a payment method or paid service.
4. Wait for the first deploy to finish, then open the generated HTTPS URL. The first visit after idle may show Render's wake-up page for about a minute.
5. Verify `/api/health`, room creation, joining from a second device, chat, and synchronized actions.
6. Put the verified public URL in `SUBMISSION.txt` and submit the title, `cover.svg`, description, and link on the contest page.

The running game has no login requirement. Anyone with its URL can create or join a room. Keep the source repository private; only the deployed game link needs to be public.
