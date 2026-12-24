"""Read one message on stdin. External mail always uses TLS and a pinned network address."""
import json
import smtplib
import socket
import ssl
import sys
from email.message import EmailMessage


def deliver(job):
    options = job["config"]
    local = job["demo"]
    host, port, ip = options["host"], options["port"], job["ip"]
    if local:
        if host != "127.0.0.1" or ip != host:
            raise ValueError()
    elif port not in (465, 587):
        raise ValueError()
    context = ssl.create_default_context()

    class Transport(smtplib.SMTP):
        # Require every RCPT before DATA so a retry never resends to a partial recipient list.
        def rcpt(self, recip, options=()):
            reply = super().rcpt(recip, options)
            if reply[0] not in (250, 251):
                self.rset()
                raise smtplib.SMTPRecipientsRefused({recip: reply})
            return reply

        def _get_socket(self, hostname, number, timeout):
            sock = socket.create_connection((ip, number), timeout=timeout)
            if not local and port == 465:
                return context.wrap_socket(sock, server_hostname=hostname)
            return sock

    letter = EmailMessage()
    letter["From"] = options["from"]
    letter["To"] = ", ".join(options["to"])
    letter["Message-ID"] = "<" + job["id"] + "@ontology-studio.local>"
    letter["Subject"] = job["subject"]
    letter.set_content(job["body"], cte="base64")
    with Transport(host, port, timeout=9, local_hostname="ontology-studio.local") as server:
        if not local:
            if port == 587:
                server.starttls(context=context)
            server.login(options["user"], options["password"])
        if server.send_message(letter):
            raise RuntimeError()


if __name__ == "__main__":
    try:
        deliver(json.load(sys.stdin))
        print("accepted")
    except Exception:
        sys.exit(1)
