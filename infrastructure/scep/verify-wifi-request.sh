#!/bin/sh
# scepserver runs this with a Wi-Fi certificate request on stdin and signs it
# only if this succeeds. ClassGuard decides, see verifyRequest() in
# backend/src/services/radiusCertificates.js.
exec curl -fsS -o /dev/null -X POST -H "X-Internal-Secret: ${INTERNAL_SECRET}" \
  -H 'Content-Type: application/pkcs10' --data-binary @- \
  http://api:3001/api/v1/radius/certificates/verify-request
