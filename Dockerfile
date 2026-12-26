FROM nginx:stable-alpine
COPY --chmod=644 index.html /usr/share/nginx/html/index.html
COPY --chmod=644 default.conf /etc/nginx/conf.d/default.conf
COPY --chmod=755 check-secret.sh /usr/local/bin/check-secret
ENTRYPOINT ["/usr/local/bin/check-secret"]
