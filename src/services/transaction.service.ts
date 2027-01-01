import { errorSummary } from 'src/utils/log';
import { CategoryKind } from 'src/enums';
import { exportTransactionsToCsv } from 'src/utils/export-csv';
import { transactionQuery } from 'src/utils/transaction-query';
import { Injectable, Logger } from '@nestjs/common';
import { dispatch } from 'nact';
import { BudgetActor } from 'src/actors/budget.actor';
import { CategoryActor } from 'src/actors/category.actor';
import { ApiResponseDto } from 'src/common/api.response.dto';
import { PagedResults } from 'src/common/paged.results.dto';
import { UserJwtDetails } from 'src/dtos/auth/user.jwt.details';
import { GroupedTransactionDto } from 'src/dtos/transaction/grouped.transaction.dto';
import { TransactionFilter } from 'src/dtos/transaction/transaction.filter.dto';
import { TransactionForExport } from 'src/dtos/transaction/transaction.for.export.dto';
import { TransactionRequest } from 'src/dtos/transaction/transaction.request.dto';
import { CommonResponses } from 'src/helper/common.responses.helper';
import { ImageService } from 'src/services/image.service';
import { TransactionRepository } from 'src/repositories/transaction.repository';
import { Transaction } from 'src/schemas/transaction.schema';
import { convertFileExtensionToBase64FileType, generateId } from 'src/utils';
import { SubscriptionRepository } from 'src/repositories/subscription.repository';
import { FileContentResponse } from 'src/dtos/common/file-content-response';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { ExportTransactionToExcel } from 'src/utils/export-utlity';
import { RecurringTransactionService } from 'src/services/recurring.transaction.service';
import { AccountService } from 'src/services/account.service';

@Injectable()
export class TransactionService {
  private readonly logger = new Logger(TransactionService.name);
  constructor(
    private readonly transactionRepository: TransactionRepository,
    private readonly imageService: ImageService,
    private readonly budgetActor: BudgetActor,
    private readonly categoryActor: CategoryActor,
    private readonly subscriptionRepository: SubscriptionRepository,
    private readonly recurringTransactionService: RecurringTransactionService,
    private readonly accountService: AccountService,
    @InjectModel(Transaction.name)
    private readonly transactionModel: Model<Transaction>,
  ) {}

  //get transactions for export to pdf
  async exportTransactions(
    filter: TransactionFilter,
    user: UserJwtDetails,
  ): Promise<ApiResponseDto<TransactionForExport[]>> {
    try {
      const transactions =
        await this.transactionRepository.getTransactionsForExport(filter, user);

      //prepare data for export to pdf
      const data: TransactionForExport[] = transactions.map((item) => {
        return {
          amount: item.amount,
          description: item.description,
          category: item.category,
          currency: item.currency,
          createdAt: item.createdAt,
        };
      });

      return CommonResponses.OkResponse(
        data,
        'Transactions for export to pdf retrieved successfully',
      );
    } catch (error) {
      this.logger.error(
        'an error occurred while getting transactions for export to pdf\n',
        user?.id,
        errorSummary(error),
      );
      return CommonResponses.InternalServerErrorResponse<Transaction[]>(
        'An error occurred while getting transactions for export to pdf',
      );
    }
  }

  //get budget transactions
  async getTransactionsForBudget(
    budgetId: string,
    userId: string,
  ): Promise<ApiResponseDto<Transaction[]>> {
    try {
      this.logger.debug(
        'received request to get transactions for budget\n',
        budgetId,
        userId,
      );
      const transactions =
        await this.transactionRepository.getTransactionsForBudget(
          budgetId,
          userId,
        );

      return CommonResponses.OkResponse(
        transactions,
        'Transactions for budget retrieved successfully',
      );
    } catch (error) {
      this.logger.error(
        'an error occurred while getting transactions for budget\n',
        budgetId,
        errorSummary(error),
      );
      return CommonResponses.InternalServerErrorResponse<Transaction[]>(
        'An error occurred while getting transactions for budget',
      );
    }
  }

  //get grouped transactions
  async getGroupedTransactions(
    filter: TransactionFilter,
    user: UserJwtDetails,
  ): Promise<ApiResponseDto<GroupedTransactionDto>> {
    try {
      const groupedTransactions =
        await this.transactionRepository.getGroupedTransactions(filter, user);
      return CommonResponses.OkResponse(
        groupedTransactions,
        'Grouped transactions retrieved successfully',
      );
    } catch (error) {
      this.logger.error(
        'an error occurred while getting grouped transactions\n',
        user?.id,
        errorSummary(error),
      );
      return CommonResponses.InternalServerErrorResponse<GroupedTransactionDto>(
        'An error occurred while getting grouped transactions',
      );
    }
  }

  //get transaction for chart data by period
  async getTransactionForChart(
    user: UserJwtDetails,
    period: string,
  ): Promise<ApiResponseDto<{ type: string; amount: number }[]>> {
    try {
      this.logger.debug(
        'received request to get transaction for chart\n',
        user?.id,
      );
      const transactions =
        await this.transactionRepository.getTransactionForChart(user, period);

      return CommonResponses.OkResponse(
        transactions,
        'Transaction for chart retrieved successfully',
      );
    } catch (error) {
      this.logger.error(
        'an error occurred while getting transaction for chart\n',
        user?.id,
        errorSummary(error),
      );
      return CommonResponses.InternalServerErrorResponse(
        'An error occurred while getting transaction for chart',
      );
    }
  }

  //get transaction revenue summary for income and expense by period
  async getTransactionRevenueSummary(
    user: UserJwtDetails,
    period: string,
  ): Promise<ApiResponseDto<any>> {
    try {
      this.logger.debug(
        'received request to get transaction revenue summary\n',
        user?.id,
      );
      const transactions =
        await this.transactionRepository.getTransactionRevenueSummary(
          user,
          period,
        );

      return CommonResponses.OkResponse(
        transactions,
        'Transaction revenue summary retrieved successfully',
      );
    } catch (error) {
      this.logger.error(
        'an error occurred while getting transaction revenue summary\n',
        user?.id,
        errorSummary(error),
      );
      return CommonResponses.InternalServerErrorResponse(
        'An error occurred while getting transaction revenue summary',
      );
    }
  }

  //get transaction by id
  async getTransactionById(
    id: string,
    user: UserJwtDetails,
  ): Promise<ApiResponseDto<Transaction>> {
    try {
      this.logger.debug('received request to get transaction by id\n', id);
      const transaction = await this.transactionRepository.getTransactionById(
        id,
        user.id,
      );

      if (!transaction) {
        return CommonResponses.NotFoundResponse('Transaction not found');
      }

      return CommonResponses.OkResponse(
        transaction,
        'Transaction retrieved successfully',
      );
    } catch (error) {
      this.logger.error(
        'an error occurred while getting transaction by id\n',
        id,
        errorSummary(error),
      );
      return CommonResponses.InternalServerErrorResponse(
        'An error occurred while getting transaction by id',
      );
    }
  }

  //filter transactions
  async getTransactions(
    filter: TransactionFilter,
    user: UserJwtDetails,
  ): Promise<ApiResponseDto<PagedResults<Transaction>>> {
    try {
      const transactions = await this.transactionRepository.getTransactions(
        filter,
        user,
      );

      this.logger.debug(
        'received request to get transactions\n',
        user?.id,
        transactions.totalCount,
      );

      return CommonResponses.OkResponse(
        transactions,
        'Transactions retrieved successfully',
      );
    } catch (error) {
      this.logger.error(
        'an error occurred while getting transactions\n',
        user?.id,
        errorSummary(error),
      );
      return CommonResponses.InternalServerErrorResponse(
        'An error occurred while getting transactions',
      );
    }
  }

  async deleteTransaction(
    id: string,
    user: UserJwtDetails,
  ): Promise<ApiResponseDto<Transaction>> {
    try {
      const res = await this.transactionRepository.deleteTransaction(
        id,
        user.id,
      );
      if (!res) {
        return CommonResponses.NotFoundResponse<Transaction>(
          'Transaction not found',
        );
      }
      if (res.budgetId) {
        const totalAmount =
          await this.transactionRepository.getTotalTransactionsAmountForBudget(
            res.budgetId,
            res.userId,
          );
        dispatch(
          this.budgetActor.updateBudgetDetailsWhenTransactionDetailsIsUpdated,
          { budgetId: res.budgetId, amount: totalAmount },
        );
      }
      return CommonResponses.OkResponse(
        res,
        'Transaction removed successfully',
      );
    } catch (error) {
      this.logger.error(
        'an error occurred while deleting transaction\n',
        id,
        errorSummary(error),
      );
      return CommonResponses.InternalServerErrorResponse<Transaction>(
        'An error occurred while removing transaction',
      );
    }
  }

  //update transaction
  async updateTransaction(
    id: string,
    request: TransactionRequest,
    user: UserJwtDetails,
  ): Promise<ApiResponseDto<boolean>> {
    try {
      const doc = await this.transactionRepository.getTransactionById(
        id,
        user.id,
      );
      if (!doc) {
        return CommonResponses.NotFoundResponse('Transaction not found');
      }

      const parsed = request.date ? new Date(request.date) : null;
      const when = parsed && !isNaN(parsed.getTime()) ? parsed : null;

      const updatedDoc: Transaction = {
        ...doc,
        ...(when && {
          createdAt: when,
          month: when.getMonth(),
          year: when.getFullYear(),
        }),
        amount: request.amount,
        account: await this.accountService.resolveAccountId(
          user,
          request.account ?? doc.account,
        ),
        repeatFrequency: request.repeatFrequency,
        repeatInterval: request.repeatInterval,
        repeatTransactionEndDate: request.repeatTransactionEndDate,
        repeatTransaction: request.repeatTransaction,
        description: request.description,
        category: request.category,
        budgetId: request.budgetId,
      };

      if (request.removeInvoice) {
        updatedDoc.invoiceUrl = null;
        updatedDoc.invoiceFileName = null;
        updatedDoc.invoiceFileType = null;
      }
      if (request.invoice) {
        const receipt = await this.uploadReceipt(request);
        // Not saved without it: the app's queue tries again later.
        if (!receipt) return this.receiptFailed();
        Object.assign(updatedDoc, receipt);
      }

      const res = await this.transactionRepository.updateTransaction(
        id,
        user.id,
        updatedDoc,
      );

      if (!res) {
        return CommonResponses.FaildedDependencyResponse<boolean>(
          'Sorry, an error occured',
        );
      }

      if (updatedDoc.budgetId) {
        const totalAmount =
          await this.transactionRepository.getTotalTransactionsAmountForBudget(
            updatedDoc.budgetId,
            updatedDoc.userId,
          );
        dispatch(
          this.budgetActor.updateBudgetDetailsWhenTransactionDetailsIsUpdated,
          { budgetId: updatedDoc.budgetId, amount: totalAmount },
        );
      }

      //produce event to add category for user if it doesnt exist
      dispatch(this.categoryActor.createNewCategory, {
        user: { id: user.id, email: user.email },
        title: updatedDoc.category,
        kind: updatedDoc.type as unknown as CategoryKind,
      });

      return CommonResponses.OkResponse(
        true,
        'Transaction updated successfully',
      );
    } catch (error) {
      this.logger.error(
        'an error occurred while updating transaction',
        user?.id,
        errorSummary(error),
      );
      return CommonResponses.InternalServerErrorResponse(
        'An error occurred while updating transaction',
      );
    }
  }

  //create transaction
  async createTransaction(
    request: TransactionRequest,
    user: UserJwtDetails,
  ): Promise<ApiResponseDto<boolean>> {
    try {
      this.logger.debug('received request to creat transaction\n', user?.id);

      const { id: clientId, date, ...fields } = request;

      // A retry of a create that already went through (offline sync).
      if (clientId) {
        const owner =
          await this.transactionRepository.getTransactionOwner(clientId);
        if (owner === user.id) {
          return CommonResponses.OkResponse(true, 'Transaction already saved');
        }
        if (owner) {
          return CommonResponses.ConflictResponse(
            'A transaction with this id already exists',
          );
        }
      }

      const parsed = date ? new Date(date) : null;
      const when = parsed && !isNaN(parsed.getTime()) ? parsed : new Date();

      var subscriptionInfo =
        await this.subscriptionRepository.getUserActiveSubscriptionWithInvoiceAsync(
          user.id,
        );
      const transaction: Transaction = {
        ...fields,
        account: await this.accountService.resolveAccountId(
          user,
          fields.account,
        ),
        username: user.email,
        userId: user.id,
        createdAt: when,
        createdBy: user.email,
        id: clientId ?? generateId(),
        month: when.getMonth(),
        year: when.getFullYear(),
        updatedAt: null,
        updatedBy: null,
        invoiceId: subscriptionInfo?.invoice?.id || null,
        subscriptionId: subscriptionInfo?.subscription?.id || null,
      };

      if (request.invoice) {
        const receipt = await this.uploadReceipt(request);
        if (!receipt) return this.receiptFailed();
        Object.assign(transaction, receipt);
      }
      delete (transaction as Partial<TransactionRequest>).invoice;

      await this.transactionRepository.createTransaction(transaction);

      if (transaction.budgetId) {
        dispatch(this.budgetActor.updateBudgetDetails, transaction);
      }

      // If this transaction repeats, schedule a recurring template so the
      // background job mints future occurrences.
      if (request.repeatTransaction) {
        await this.recurringTransactionService.createFromTransaction(
          transaction,
        );
      }

      //produce event to add category for user if it doesnt exist
      dispatch(this.categoryActor.createNewCategory, {
        user: { id: user.id, email: user.email },
        title: transaction.category,
        kind: transaction.type as unknown as CategoryKind,
      });

      return CommonResponses.OkResponse(true, 'Transaction added successfully');
    } catch (error) {
      this.logger.error(
        'an error occurred while creating transaction\n',
        user?.id,
        errorSummary(error),
      );
      return CommonResponses.InternalServerErrorResponse(
        'An error occurred while creating transaction',
      );
    }
  }

  //Export transaction to excel
  /** The user's transactions matching [filter] as an Excel or CSV file
   * (`format=csv`), newest first. */
  async exportTransactionToFile(
    filter: TransactionFilter & { format?: string },
    userId: string,
  ): Promise<ApiResponseDto<FileContentResponse>> {
    try {
      const query = transactionQuery(filter, userId);
      const [transactions, accounts] = await Promise.all([
        this.transactionModel.find(query).sort({ createdAt: -1 }).lean(),
        this.accountService.accountNames(userId),
      ]);
      const accountName = (id: string) =>
        accounts.get(id) ?? (id === 'Default' ? '' : (id ?? ''));
      const res =
        String(filter.format).toLowerCase() === 'csv'
          ? exportTransactionsToCsv(transactions, accountName)
          : await ExportTransactionToExcel(transactions, accountName);
      return CommonResponses.OkResponse(res);
    } catch (error) {
      this.logger.error('could not export transactions', errorSummary(error));
      return CommonResponses.InternalServerErrorResponse<FileContentResponse>(
        'An error occurred while exporting your transactions',
      );
    }
  }

  /** Uploads the receipt in [request]; null when the upload failed. */
  private async uploadReceipt(
    request: Pick<
      TransactionRequest,
      'invoice' | 'invoiceFileName' | 'invoiceFileType'
    >,
  ): Promise<Pick<
    Transaction,
    'invoiceUrl' | 'invoiceFileName' | 'invoiceFileType'
  > | null> {
    const type = convertFileExtensionToBase64FileType(request.invoiceFileType);
    const uploaded = await this.imageService.cloudinaryUpload(
      `data:${type};base64,${request.invoice}`,
    );
    if (!uploaded?.secure_url) return null;
    return {
      invoiceUrl: uploaded.secure_url,
      invoiceFileName: request.invoiceFileName ?? null,
      invoiceFileType: request.invoiceFileType ?? null,
    };
  }

  private receiptFailed<T>(): ApiResponseDto<T> {
    return CommonResponses.BadGatewayResponse<T>(
      "Couldn't save the receipt. Please try again.",
    );
  }
}
