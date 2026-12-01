FROM alpine:3.22 AS json-auth

ARG GUACAMOLE_VERSION=1.6.0

RUN apk add --no-cache curl
RUN set -eu; \
    archive="/tmp/guacamole-auth-json-${GUACAMOLE_VERSION}.tar.gz"; \
    curl -fsSL "https://downloads.apache.org/guacamole/${GUACAMOLE_VERSION}/binary/guacamole-auth-json-${GUACAMOLE_VERSION}.tar.gz" -o "$archive"; \
    echo "49db365e0d715970d78563fada65f43c76f908eed0d26725d4b98b05b3dfb0e9  $archive" | sha256sum -c -; \
    mkdir -p /tmp/extracted /out; \
    tar -xzf "$archive" -C /tmp/extracted; \
    jar="$(find /tmp/extracted -type f -name "guacamole-auth-json-${GUACAMOLE_VERSION}.jar" -print -quit)"; \
    test -n "$jar"; \
    cp "$jar" /out/guacamole-auth-json.jar

FROM guacamole/guacamole:1.6.0

COPY --from=json-auth /out/guacamole-auth-json.jar /etc/guacamole/extensions/guacamole-auth-json.jar
