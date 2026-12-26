# ХСН LAN 1.5.0 для Mac

**[Скачать весь установщик в ZIP](https://github.com/ArtemyPetrukhin/XCN-LAN/archive/refs/heads/macOS-1.5.0.zip)** · [Исходники](https://github.com/ArtemyPetrukhin/XCN-LAN/tree/f25ed92f50809537f14e750ef6ad488e70d12e87) · [Запуск дома и вход со второго устройства](https://github.com/ArtemyPetrukhin/XCN-LAN/blob/main/dist/START-RU.md)

## Установка

1. Скачайте весь ZIP по ссылке выше. Разверните его двойным нажатием и откройте полученную папку.
2. Откройте **XCN-LAN.dmg**. Оставьте файлы с расширением `.dmgpart` рядом с ним, macOS прочитает их автоматически.
3. Перетащите **ХСН** в **Программы** и откройте оттуда. При обновлении действующего сервера сначала сделайте резервную копию и завершите ХСН.
4. Создайте пространство на одном Mac. На остальных устройствах в той же сети отсканируйте QR или откройте ссылку из настроек локальной сети. Сверьте код заявки до подтверждения.

Для macOS 14 и новее. Проверено на Apple Silicon. Включены версии для arm64 и x86_64. Сборка для тестирования подписана локально, без Developer ID и нотариализации. Gatekeeper может отклонить запуск. [Рекомендации Apple](https://support.apple.com/ru-ru/102445). Не отключайте защиту системы.

## Проверка образа

В распакованной папке выполните `shasum -a 256 -c SHA256SUMS`, затем `hdiutil verify XCN-LAN.dmg`. Все 12 частей должны пройти проверку. Для сравнения доступна [копия контрольных сумм на GitHub](https://github.com/ArtemyPetrukhin/XCN-LAN/blob/macOS-1.5.0/SHA256SUMS).

Версия исходников [`f25ed92`](https://github.com/ArtemyPetrukhin/XCN-LAN/commit/f25ed92f50809537f14e750ef6ad488e70d12e87). Инструкции и список проверок находятся в ветке [main](https://github.com/ArtemyPetrukhin/XCN-LAN).
