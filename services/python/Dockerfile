# One Python image for the academy (training dashboard), the validator (lab state authority) and the
# end-to-end test runner. Each runs with its own command and its own secrets.
FROM python:3.12.16-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PYTHONPATH=/srv/validator:/srv/academy HOME=/tmp
RUN useradd --uid 10001 --create-home --shell /usr/sbin/nologin nm2
COPY services/python/requirements.txt /tmp/requirements.txt
RUN pip install --no-cache-dir -r /tmp/requirements.txt && rm /tmp/requirements.txt
COPY services/validator /srv/validator
COPY services/academy /srv/academy
COPY labs /srv/labs
COPY docs /srv/docs
COPY services/shop/src /srv/code/src
COPY tests /srv/tests
USER 10001:10001
