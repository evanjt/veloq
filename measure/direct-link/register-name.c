// Register one address record for a chosen `.local` name with the system
// responder of a Mac or an iPhone, and hold it.
//
//     clang register-name.c -o register-name
//     ./register-name <name.local> <address> [seconds]
//
// This is the call that needs no multicast socket in the app: the system
// answers the name. It prints the result of each step and the error code the
// callback gets, then holds the record for the seconds given (default 20).
#include <arpa/inet.h>
#include <dns_sd.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/select.h>
#include <sys/time.h>

static double now_ms(void) {
  struct timeval t;
  gettimeofday(&t, NULL);
  return t.tv_sec * 1000.0 + t.tv_usec / 1000.0;
}

static double started;

static void registered(DNSServiceRef sd, DNSRecordRef record, DNSServiceFlags flags,
                       DNSServiceErrorType error, void *context) {
  (void)sd; (void)record; (void)context;
  printf("callback after %.0f ms: error %d, flags 0x%x\n", now_ms() - started, error, flags);
  fflush(stdout);
}

int main(int argc, char **argv) {
  if (argc < 3) {
    fprintf(stderr, "register-name <name.local> <address> [seconds]\n");
    return 2;
  }
  int seconds = argc > 3 ? atoi(argv[3]) : 20;
  struct in_addr address;
  if (inet_pton(AF_INET, argv[2], &address) != 1) {
    fprintf(stderr, "not an IPv4 address\n");
    return 2;
  }
  started = now_ms();
  DNSServiceRef connection = NULL;
  DNSServiceErrorType error = DNSServiceCreateConnection(&connection);
  printf("connection: error %d\n", error);
  if (error) return 1;
  DNSRecordRef record = NULL;
  error = DNSServiceRegisterRecord(connection, &record, kDNSServiceFlagsUnique, 0, argv[1],
                                   kDNSServiceType_A, kDNSServiceClass_IN, sizeof address,
                                   &address, 120, registered, NULL);
  printf("register: error %d\n", error);
  fflush(stdout);
  if (error) return 1;
  int fd = DNSServiceRefSockFD(connection);
  double until = now_ms() + seconds * 1000.0;
  while (now_ms() < until) {
    fd_set set;
    FD_ZERO(&set);
    FD_SET(fd, &set);
    struct timeval wait = {1, 0};
    if (select(fd + 1, &set, NULL, NULL, &wait) > 0) {
      error = DNSServiceProcessResult(connection);
      if (error) {
        printf("process: error %d\n", error);
        return 1;
      }
    }
  }
  DNSServiceRefDeallocate(connection);
  return 0;
}
