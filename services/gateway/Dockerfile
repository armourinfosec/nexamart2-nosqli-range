# Gateway for NexaMart2 (8080) and the NoSQLi Range academy (8090). The configuration is baked into the
# image, so the range needs no bind mounts. Runs as the unprivileged nginx user (uid 101).
FROM nginx:1.27.5-alpine
COPY services/gateway/nginx.conf /etc/nginx/nginx.conf
USER 101:101
EXPOSE 8080 8090
ENTRYPOINT ["nginx", "-g", "daemon off;"]
