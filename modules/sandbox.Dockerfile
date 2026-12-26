FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f
WORKDIR /opt/counter
# Keep the unprivileged runner independent of the packager's umask.
COPY --chmod=0444 counter.cjs ZOD-LICENSE ./
USER 65532:65532
ENTRYPOINT ["node","--max-old-space-size=64","--disable-proto=throw","/opt/counter/counter.cjs"]
