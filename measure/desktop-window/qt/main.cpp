// An empty Qt Quick window that says when its second frame is on screen.
#include <QGuiApplication>
#include <QQmlApplicationEngine>
#include <QQuickWindow>
#include <QTcpSocket>

int main(int argc, char **argv) {
  QGuiApplication app(argc, argv);
  QQmlApplicationEngine engine;
  engine.loadData("import QtQuick\nWindow { width: 1280; height: 800; visible: true; Text { text: 'Probe' } }");
  auto *window = qobject_cast<QQuickWindow *>(engine.rootObjects().value(0));
  const QString mark = argc > 1 ? argv[1] : QString();
  int frames = 0;
  QObject::connect(window, &QQuickWindow::frameSwapped, window, [&] {
    if (++frames == 2 && !mark.isEmpty()) {
      const auto host = mark.section('/', 0, 0);
      QTcpSocket socket;
      socket.connectToHost(host.section(':', 0, 0), host.section(':', 1).toInt());
      socket.waitForConnected();
      socket.write(("POST /" + mark.section('/', 1) + " HTTP/1.1\r\nHost: " + host + "\r\nContent-Length: 0\r\n\r\n").toUtf8());
      socket.waitForReadyRead();
    } else if (frames < 2) window->update();
  }, Qt::QueuedConnection);
  window->update();
  return app.exec();
}
