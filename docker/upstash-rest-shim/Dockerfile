# الغرض: صورةُ محوّلِ Upstash REST — مستقلّةٌ عن workspace المستودع، بحزمةِ ioredis
#   خاصّةٍ بها، فلا تُضافُ إلى bun.lock الرئيسي ولا يطالها حارسُ انحرافِ البيئة.
# ينتمي إلى: docker/upstash-rest-shim
FROM oven/bun:1.4.5@sha256:3aa040e5445efa09d75bb428a64ba50db13e2b3ac9b6b0c7f145615f62b2ee18
WORKDIR /shim

COPY package.json ./
RUN bun install

COPY shim.ts ./

ENV NODE_ENV=production
EXPOSE 8081
CMD ["bun", "run", "shim.ts"]
